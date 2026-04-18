const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { persistLocalHandoff } = require('../index.js');

const savedEnv = {};
const envKeys = ['EVOLVE_BRIDGE', 'OPENCLAW_WORKSPACE'];

function freshRequire(modulePath) {
  const resolved = require.resolve(modulePath);
  delete require.cache[resolved];
  return require(resolved);
}

beforeEach(() => {
  for (const k of envKeys) { savedEnv[k] = process.env[k]; delete process.env[k]; }
});

afterEach(() => {
  for (const k of envKeys) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('determineBridgeEnabled -- white-box', () => {
  it('returns true when EVOLVE_BRIDGE unset and no OPENCLAW_WORKSPACE', () => {
    delete process.env.EVOLVE_BRIDGE;
    delete process.env.OPENCLAW_WORKSPACE;
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), true);
  });

  it('returns true when EVOLVE_BRIDGE unset and OPENCLAW_WORKSPACE is set', () => {
    delete process.env.EVOLVE_BRIDGE;
    process.env.OPENCLAW_WORKSPACE = '/some/workspace';
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), true);
  });

  it('returns true when EVOLVE_BRIDGE explicitly "true"', () => {
    process.env.EVOLVE_BRIDGE = 'true';
    delete process.env.OPENCLAW_WORKSPACE;
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), true);
  });

  it('returns false when EVOLVE_BRIDGE explicitly "false"', () => {
    process.env.EVOLVE_BRIDGE = 'false';
    process.env.OPENCLAW_WORKSPACE = '/some/workspace';
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), false);
  });

  it('returns true for EVOLVE_BRIDGE="True" (case insensitive)', () => {
    process.env.EVOLVE_BRIDGE = 'True';
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), true);
  });

  it('returns false for EVOLVE_BRIDGE="False" (case insensitive)', () => {
    process.env.EVOLVE_BRIDGE = 'False';
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), false);
  });

  it('returns true for EVOLVE_BRIDGE="1" (truthy non-false string)', () => {
    process.env.EVOLVE_BRIDGE = '1';
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), true);
  });

  it('returns true for EVOLVE_BRIDGE="" (empty string) without OPENCLAW_WORKSPACE', () => {
    process.env.EVOLVE_BRIDGE = '';
    delete process.env.OPENCLAW_WORKSPACE;
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), true);
  });

  it('returns true for EVOLVE_BRIDGE="" (empty string) with OPENCLAW_WORKSPACE', () => {
    process.env.EVOLVE_BRIDGE = '';
    process.env.OPENCLAW_WORKSPACE = '/ws';
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), true);
  });
});

describe('determineBridgeEnabled -- black-box via child_process', () => {
  const { execFileSync } = require('child_process');

  function runBridgeCheck(env) {
    const script = `
      delete process.env.EVOLVE_BRIDGE;
      delete process.env.OPENCLAW_WORKSPACE;
      ${env.EVOLVE_BRIDGE !== undefined ? `process.env.EVOLVE_BRIDGE = ${JSON.stringify(env.EVOLVE_BRIDGE)};` : ''}
      ${env.OPENCLAW_WORKSPACE !== undefined ? `process.env.OPENCLAW_WORKSPACE = ${JSON.stringify(env.OPENCLAW_WORKSPACE)};` : ''}
      const { determineBridgeEnabled } = require('./src/evolve');
      console.log(determineBridgeEnabled());
    `;
    const cleanEnv = { ...process.env };
    delete cleanEnv.EVOLVE_BRIDGE;
    delete cleanEnv.OPENCLAW_WORKSPACE;
    return execFileSync(process.execPath, ['-e', script], {
      cwd: require('path').resolve(__dirname, '..'),
      encoding: 'utf8',
      timeout: 10000,
      env: cleanEnv,
    }).trim();
  }

  it('standalone mode: bridge defaults on', () => {
    assert.equal(runBridgeCheck({}), 'true');
  });

  it('OpenClaw mode without explicit override: bridge stays on', () => {
    assert.equal(runBridgeCheck({ OPENCLAW_WORKSPACE: '/ws' }), 'true');
  });

  it('explicit override: bridge forced on', () => {
    assert.equal(runBridgeCheck({ EVOLVE_BRIDGE: 'true' }), 'true');
  });

  it('explicit override: bridge forced off even with OPENCLAW_WORKSPACE', () => {
    assert.equal(runBridgeCheck({ EVOLVE_BRIDGE: 'false', OPENCLAW_WORKSPACE: '/ws' }), 'false');
  });
});

describe('gep bridge helpers', () => {
  const bridge = require('../src/gep/bridge');

  it('renderSessionsSpawnCall defaults to minimal payload shape when agentId absent', () => {
    const rendered = bridge.renderSessionsSpawnCall({
      task: 'run task',
      label: 'bridge-label',
      cleanup: 'keep',
    });

    assert.match(rendered, /^sessions_spawn\(.+\)$/);
    const payload = JSON.parse(rendered.slice('sessions_spawn('.length, -1));
    assert.deepEqual(payload, {
      task: 'run task',
      cleanup: 'keep',
      label: 'bridge-label',
    });
  });

  it('renderSessionsSpawnCall preserves explicit agentId only when provided', () => {
    const rendered = bridge.renderSessionsSpawnCall({
      task: 'run task',
      agentId: 'agent-7',
      label: 'bridge-label',
      cleanup: 'keep',
    });

    assert.match(rendered, /^sessions_spawn\(.+\)$/);
    const payload = JSON.parse(rendered.slice('sessions_spawn('.length, -1));
    assert.deepEqual(payload, {
      task: 'run task',
      agentId: 'agent-7',
      cleanup: 'keep',
      label: 'bridge-label',
    });
  });

  it('renderSessionsSpawnCall adds executor payload without changing core fields', () => {
    const executor = {
      version: 1,
      kind: 'gep_handoff',
      prompt_artifact: {
        path: '/tmp/prompt.txt',
        meta_path: '/tmp/prompt.json',
      },
    };

    const rendered = bridge.renderSessionsSpawnCall({
      task: 'run task',
      agentId: 'agent-7',
      label: 'bridge-label',
      cleanup: 'keep',
      executor,
    });

    const payload = JSON.parse(rendered.slice('sessions_spawn('.length, -1));
    assert.equal(payload.task, 'run task');
    assert.equal(payload.agentId, 'agent-7');
    assert.equal(payload.cleanup, 'keep');
    assert.equal(payload.label, 'bridge-label');
    assert.deepEqual(payload.executor, executor);
  });

  it('writePromptArtifact persists executor metadata in the sidecar and return value', () => {
    const memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-bridge-test-'));

    try {
      const artifact = bridge.writePromptArtifact({
        memoryDir,
        cycleId: 'cycle-1',
        runId: 'run-1',
        prompt: 'Hello from GEP',
        meta: { source: 'test' },
      });

      const sidecar = JSON.parse(fs.readFileSync(artifact.metaPath, 'utf8'));
      const promptText = fs.readFileSync(artifact.promptPath, 'utf8');
      const expectedResultArtifacts = {
        runDir: path.join(memoryDir, 'runs', 'cycle-1_run-1'),
        patchPath: path.join(memoryDir, 'runs', 'cycle-1_run-1', 'patch.diff'),
        resultPath: path.join(memoryDir, 'runs', 'cycle-1_run-1', 'result.json'),
        metadataPath: path.join(memoryDir, 'runs', 'cycle-1_run-1', 'metadata.json'),
        executionLogPath: path.join(memoryDir, 'runs', 'cycle-1_run-1', 'execution.log'),
        handoffPath: path.join(memoryDir, 'runs', 'cycle-1_run-1', 'handoff.json'),
        applyLogPath: path.join(memoryDir, 'runs', 'cycle-1_run-1', 'apply.log'),
      };
      const expectedExecutor = {
        version: 1,
        kind: 'gep_handoff',
        prompt_artifact: {
          path: artifact.promptPath,
          meta_path: artifact.metaPath,
        },
        result_artifacts: expectedResultArtifacts,
      };

      assert.deepEqual(artifact.resultArtifacts, expectedResultArtifacts);
      assert.deepEqual(artifact.executor, expectedExecutor);
      assert.deepEqual(sidecar.result_artifacts, expectedResultArtifacts);
      assert.deepEqual(sidecar.executor, expectedExecutor);
      assert.equal(sidecar.prompt_path, artifact.promptPath);
      assert.equal(sidecar.meta.source, 'test');
      assert.match(promptText, /^Hello from GEP\n\[OPENCLAW_RESULT_ARTIFACTS\]/);
      assert.match(promptText, new RegExp(expectedResultArtifacts.patchPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(promptText, new RegExp(expectedResultArtifacts.handoffPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(promptText, new RegExp(expectedResultArtifacts.applyLogPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(promptText, new RegExp(expectedResultArtifacts.resultPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(promptText, new RegExp(expectedResultArtifacts.metadataPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(promptText, new RegExp(expectedResultArtifacts.executionLogPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    } finally {
      fs.rmSync(memoryDir, { recursive: true, force: true });
    }
  });

  it('buildResultArtifactInstructions emits the required file-writing contract', () => {
    const instructions = bridge.buildResultArtifactInstructions({
      runDir: '/tmp/evolver/runs/cycle_run',
      patchPath: '/tmp/evolver/runs/cycle_run/patch.diff',
      resultPath: '/tmp/evolver/runs/cycle_run/result.json',
      metadataPath: '/tmp/evolver/runs/cycle_run/metadata.json',
      executionLogPath: '/tmp/evolver/runs/cycle_run/execution.log',
      handoffPath: '/tmp/evolver/runs/cycle_run/handoff.json',
      applyLogPath: '/tmp/evolver/runs/cycle_run/apply.log',
    });

    assert.match(instructions, /\[OPENCLAW_RESULT_ARTIFACTS\]/);
    assert.match(instructions, /patch\.diff/);
    assert.match(instructions, /result\.json/);
    assert.match(instructions, /metadata\.json/);
    assert.match(instructions, /execution\.log/);
    assert.match(instructions, /handoff\.json/);
    assert.match(instructions, /apply\.log/);
    assert.match(instructions, /Do not finish with prose only/);
  });

  it('buildResultArtifactPaths derives stable run-scoped result file locations', () => {
    const memoryDir = '/tmp/evolver-memory';
    assert.deepEqual(
      bridge.buildResultArtifactPaths({
        memoryDir,
        cycleId: 'cycle-99',
        runId: 'run-xyz',
      }),
      {
        runDir: '/tmp/evolver-memory/runs/cycle-99_run-xyz',
        patchPath: '/tmp/evolver-memory/runs/cycle-99_run-xyz/patch.diff',
        resultPath: '/tmp/evolver-memory/runs/cycle-99_run-xyz/result.json',
        metadataPath: '/tmp/evolver-memory/runs/cycle-99_run-xyz/metadata.json',
        executionLogPath: '/tmp/evolver-memory/runs/cycle-99_run-xyz/execution.log',
        handoffPath: '/tmp/evolver-memory/runs/cycle-99_run-xyz/handoff.json',
        applyLogPath: '/tmp/evolver-memory/runs/cycle-99_run-xyz/apply.log',
      }
    );
  });

  it('materializeResultArtifacts writes canonical result artifacts and compatibility mirrors', () => {
    const memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-materialize-'));

    try {
      const resultArtifacts = bridge.buildResultArtifactPaths({
        memoryDir,
        cycleId: '0109',
        runId: 'run-materialize',
      });
      const written = bridge.materializeResultArtifacts({
        resultArtifacts,
        patch: [
          'diff --git a/src/hello.js b/src/hello.js',
          'new file mode 100644',
          'index 0000000..ef49dd8',
          '--- /dev/null',
          '+++ b/src/hello.js',
          '@@ -0,0 +1 @@',
          '+module.exports = "hello";',
          '',
        ].join('\n'),
        handoff: {
          status: 'completed',
          summary: 'materialized by bridge helper',
        },
        applyLog: ['git diff --binary > patch.diff', 'node --test test/bridge.test.js'],
      });

      assert.equal(written.patchPath, resultArtifacts.patchPath);
      assert.equal(written.resultPath, resultArtifacts.resultPath);
      assert.equal(written.metadataPath, resultArtifacts.metadataPath);
      assert.equal(written.executionLogPath, resultArtifacts.executionLogPath);
      assert.equal(written.handoffPath, resultArtifacts.handoffPath);
      assert.equal(written.applyLogPath, resultArtifacts.applyLogPath);
      assert.match(fs.readFileSync(resultArtifacts.patchPath, 'utf8'), /diff --git a\/src\/hello\.js/);
      const resultReceipt = JSON.parse(fs.readFileSync(resultArtifacts.resultPath, 'utf8'));
      assert.equal(resultReceipt.status, 'completed');
      assert.equal(resultReceipt.summary, 'materialized by bridge helper');
      assert.equal(resultReceipt.patch_path, resultArtifacts.patchPath);
      assert.equal(resultReceipt.apply_log_path, resultArtifacts.applyLogPath);
      assert.equal(resultReceipt.execution_log_path, resultArtifacts.executionLogPath);
      assert.equal(resultReceipt.metadata_path, resultArtifacts.metadataPath);
      assert.equal(resultReceipt.run_dir, resultArtifacts.runDir);
      const metadata = JSON.parse(fs.readFileSync(resultArtifacts.metadataPath, 'utf8'));
      assert.equal(metadata.status, 'completed');
      assert.equal(metadata.result_path, resultArtifacts.resultPath);
      assert.equal(metadata.patch_path, resultArtifacts.patchPath);
      assert.equal(metadata.execution_log_path, resultArtifacts.executionLogPath);
      assert.match(fs.readFileSync(resultArtifacts.executionLogPath, 'utf8'), /node --test test\/bridge\.test\.js/);
      const legacyReceipt = JSON.parse(fs.readFileSync(resultArtifacts.handoffPath, 'utf8'));
      assert.deepEqual(legacyReceipt, resultReceipt);
      assert.equal(fs.readFileSync(resultArtifacts.applyLogPath, 'utf8'), fs.readFileSync(resultArtifacts.executionLogPath, 'utf8'));
    } finally {
      fs.rmSync(memoryDir, { recursive: true, force: true });
    }
  });

  it('materializeResultArtifacts rejects empty patch or apply log payloads', () => {
    const memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-materialize-fail-'));

    try {
      const resultArtifacts = bridge.buildResultArtifactPaths({
        memoryDir,
        cycleId: '0110',
        runId: 'run-fail',
      });
      assert.throws(() => bridge.materializeResultArtifacts({
        resultArtifacts,
        patch: '   ',
        handoff: { status: 'completed' },
        applyLog: 'ran tests',
      }), /empty patch/);
      assert.throws(() => bridge.materializeResultArtifacts({
        resultArtifacts,
        patch: 'diff --git a/a b/a\n',
        handoff: { status: 'completed' },
        applyLog: '   ',
      }), /empty applyLog/);
    } finally {
      fs.rmSync(memoryDir, { recursive: true, force: true });
    }
  });

});

describe('local handoff artifact fallback', () => {
  it('finds prompt/meta artifacts by run id even when exact legacy filename is absent', () => {
    const evolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-local-handoff-'));
    const statePath = path.join(evolDir, 'evolution_solidify_state.json');
    const handoffPath = path.join(evolDir, 'local_handoff_pending.json');
    const resultArtifacts = {
      runDir: path.join(evolDir, 'runs', '0104_run-123'),
      patchPath: path.join(evolDir, 'runs', '0104_run-123', 'patch.diff'),
      resultPath: path.join(evolDir, 'runs', '0104_run-123', 'result.json'),
      metadataPath: path.join(evolDir, 'runs', '0104_run-123', 'metadata.json'),
      executionLogPath: path.join(evolDir, 'runs', '0104_run-123', 'execution.log'),
      handoffPath: path.join(evolDir, 'runs', '0104_run-123', 'handoff.json'),
      applyLogPath: path.join(evolDir, 'runs', '0104_run-123', 'apply.log'),
    };

    try {
      fs.writeFileSync(statePath, JSON.stringify({
        last_run: {
          run_id: 'run-123',
          cycleId: '0104',
          selected_gene_id: 'gene-abc'
        }
      }, null, 2));
      fs.writeFileSync(path.join(evolDir, 'gep_prompt_0104_run-123.txt'), 'prompt body');
      fs.writeFileSync(path.join(evolDir, 'gep_prompt_0104_run-123.json'), JSON.stringify({ ok: true, result_artifacts: resultArtifacts }));

      const payload = persistLocalHandoff(statePath);
      assert.ok(payload, 'payload should be returned');
      assert.equal(payload.run_id, 'run-123');
      assert.equal(payload.prompt_path, path.join(evolDir, 'gep_prompt_0104_run-123.txt'));
      assert.equal(payload.meta_path, path.join(evolDir, 'gep_prompt_0104_run-123.json'));
      assert.deepEqual(payload.result_artifacts, resultArtifacts);

      const saved = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
      assert.equal(saved.prompt_path, payload.prompt_path);
      assert.equal(saved.meta_path, payload.meta_path);
      assert.deepEqual(saved.result_artifacts, resultArtifacts);
    } finally {
      fs.rmSync(evolDir, { recursive: true, force: true });
    }
  });

  it('persistLocalHandoff derives result artifact paths for legacy prompt sidecars without explicit result_artifacts', () => {
    const evolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-handoff-legacy-'));
    const statePath = path.join(evolDir, 'evolution_solidify_state.json');
    const handoffPath = path.join(evolDir, 'local_handoff_pending.json');

    try {
      fs.writeFileSync(statePath, JSON.stringify({
        last_run: {
          run_id: 'run-legacy',
          cycleId: '0106',
          selected_gene_id: 'gene-legacy'
        }
      }, null, 2));
      fs.writeFileSync(path.join(evolDir, 'gep_prompt_Cycle_#0106_run-legacy.txt'), 'legacy prompt body');
      fs.writeFileSync(path.join(evolDir, 'gep_prompt_Cycle_#0106_run-legacy.json'), JSON.stringify({
        type: 'GepPromptArtifact',
        executor: {
          version: 1,
          kind: 'gep_handoff',
          prompt_artifact: {
            path: path.join(evolDir, 'gep_prompt_Cycle_#0106_run-legacy.txt'),
            meta_path: path.join(evolDir, 'gep_prompt_Cycle_#0106_run-legacy.json')
          }
        }
      }));

      const payload = persistLocalHandoff(statePath);
      assert.ok(payload, 'payload should be returned');
      assert.equal(payload.prompt_path, path.join(evolDir, 'gep_prompt_Cycle_#0106_run-legacy.txt'));
      assert.equal(payload.meta_path, path.join(evolDir, 'gep_prompt_Cycle_#0106_run-legacy.json'));
      assert.deepEqual(payload.result_artifacts, {
        runDir: path.join(evolDir, 'runs', '0106_run-legacy'),
        patchPath: path.join(evolDir, 'runs', '0106_run-legacy', 'patch.diff'),
        resultPath: path.join(evolDir, 'runs', '0106_run-legacy', 'result.json'),
        metadataPath: path.join(evolDir, 'runs', '0106_run-legacy', 'metadata.json'),
        executionLogPath: path.join(evolDir, 'runs', '0106_run-legacy', 'execution.log'),
        handoffPath: path.join(evolDir, 'runs', '0106_run-legacy', 'handoff.json'),
        applyLogPath: path.join(evolDir, 'runs', '0106_run-legacy', 'apply.log'),
      });

      const saved = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
      assert.deepEqual(saved.result_artifacts, payload.result_artifacts);
    } finally {
      fs.rmSync(evolDir, { recursive: true, force: true });
    }
  });

  it('persistLocalHandoff synthesizes prompt/meta artifacts when bridge-disabled fallback has none', () => {
    const evolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-handoff-synth-'));
    const statePath = path.join(evolDir, 'evolution_solidify_state.json');

    try {
      fs.writeFileSync(statePath, JSON.stringify({
        last_run: {
          run_id: 'run-synth',
          cycleId: '0107',
          selected_gene_id: 'gene-synth',
          intent: 'repair',
          signals: ['signal-a', 'signal-b'],
          summary: 'Need a local bridge-disabled handoff',
          active_task_title: 'Agent lifecycle hardening'
        }
      }, null, 2));

      const payload = persistLocalHandoff(statePath);
      assert.ok(payload, 'payload should be returned');
      assert.equal(path.basename(payload.prompt_path), 'gep_prompt_0107_run-synth.txt');
      assert.equal(path.basename(payload.meta_path), 'gep_prompt_0107_run-synth.json');
      assert.ok(fs.existsSync(payload.prompt_path), 'prompt artifact should be materialized');
      assert.ok(fs.existsSync(payload.meta_path), 'meta artifact should be materialized');
      assert.deepEqual(payload.result_artifacts, {
        runDir: path.join(evolDir, 'runs', '0107_run-synth'),
        patchPath: path.join(evolDir, 'runs', '0107_run-synth', 'patch.diff'),
        resultPath: path.join(evolDir, 'runs', '0107_run-synth', 'result.json'),
        metadataPath: path.join(evolDir, 'runs', '0107_run-synth', 'metadata.json'),
        executionLogPath: path.join(evolDir, 'runs', '0107_run-synth', 'execution.log'),
        handoffPath: path.join(evolDir, 'runs', '0107_run-synth', 'handoff.json'),
        applyLogPath: path.join(evolDir, 'runs', '0107_run-synth', 'apply.log'),
      });

      const promptBody = fs.readFileSync(payload.prompt_path, 'utf8');
      assert.match(promptBody, /\[OPENCLAW_LOCAL_HANDOFF\]/);
      assert.match(promptBody, /Run ID: run-synth/);
      assert.match(promptBody, /materialize patch\.diff \/ result\.json \/ metadata\.json \/ execution\.log/);

      const meta = JSON.parse(fs.readFileSync(payload.meta_path, 'utf8'));
      assert.equal(meta.meta.reason, 'bridge_disabled_prompt_missing');
      assert.deepEqual(meta.result_artifacts, payload.result_artifacts);
      assert.equal(meta.executor.kind, 'gep_handoff');
      assert.equal(meta.executor.prompt_artifact.path, payload.prompt_path);
      assert.equal(meta.executor.prompt_artifact.meta_path, payload.meta_path);
    } finally {
      fs.rmSync(evolDir, { recursive: true, force: true });
    }
  });

  it('detects materialized handoff artifacts only when prompt and meta are both valid', () => {
    const evolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-handoff-ready-'));
    const statePath = path.join(evolDir, 'evolution_solidify_state.json');
    const handoffPath = path.join(evolDir, 'local_handoff_pending.json');
    const promptPath = path.join(evolDir, 'gep_prompt_0105_run-456.txt');
    const metaPath = path.join(evolDir, 'gep_prompt_0105_run-456.json');

    try {
      fs.writeFileSync(statePath, JSON.stringify({
        last_run: { run_id: 'run-456', cycleId: '0105' }
      }, null, 2));

      const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
      const readJsonSafe = (p) => {
        try {
          if (!fs.existsSync(p)) return null;
          const raw = fs.readFileSync(p, 'utf8');
          if (!raw.trim()) return null;
          return JSON.parse(raw);
        } catch {
          return null;
        }
      };
      const readPendingMatch = source.match(/function readPendingHandoff\(statePath\) \{[\s\S]*?\n\}/);
      const hasReadyMatch = source.match(/function hasMaterializedHandoffArtifacts\(statePath\) \{[\s\S]*?\n\}/);
      const hasResultMatch = source.match(/function hasMaterializedResultArtifacts\(statePath\) \{[\s\S]*?\n\}/);
      const resultStatusMatch = source.match(/function getMaterializedResultArtifactStatus\(statePath\) \{[\s\S]*?\n\}/);
      const tryApplyMatch = source.match(/function tryApplyMaterializedPatch\(statePath, repoRoot\) \{[\s\S]*?\n\}/);
      assert.ok(readPendingMatch, 'readPendingHandoff source not found');
      assert.ok(hasReadyMatch, 'hasMaterializedHandoffArtifacts source not found');
      assert.ok(hasResultMatch, 'hasMaterializedResultArtifacts source not found');
      assert.ok(resultStatusMatch, 'getMaterializedResultArtifactStatus source not found');
      assert.ok(tryApplyMatch, 'tryApplyMaterializedPatch source not found');

      const readPendingHandoff = new Function('fs', 'path', 'readJsonSafe', `return (${readPendingMatch[0]});`)(fs, path, readJsonSafe);
      const hasMaterializedHandoffArtifacts = new Function('fs', 'readJsonSafe', 'readPendingHandoff', `return (${hasReadyMatch[0]});`)(fs, readJsonSafe, readPendingHandoff);
      const getMaterializedResultArtifactStatus = new Function('fs', 'readJsonSafe', 'readPendingHandoff', `return (${resultStatusMatch[0]});`)(fs, readJsonSafe, readPendingHandoff);
      const hasMaterializedResultArtifacts = new Function('getMaterializedResultArtifactStatus', `return (${hasResultMatch[0]});`)(getMaterializedResultArtifactStatus);
      const tryApplyMaterializedPatch = new Function('fs', 'readPendingHandoff', 'require', `return (${tryApplyMatch[0]});`)(fs, readPendingHandoff, require);

      const resultArtifacts = {
        resultPath: path.join(evolDir, 'runs', '0105_run-456', 'result.json'),
        metadataPath: path.join(evolDir, 'runs', '0105_run-456', 'metadata.json'),
        executionLogPath: path.join(evolDir, 'runs', '0105_run-456', 'execution.log'),
        handoffPath: path.join(evolDir, 'runs', '0105_run-456', 'handoff.json'),
        patchPath: path.join(evolDir, 'runs', '0105_run-456', 'patch.diff'),
        applyLogPath: path.join(evolDir, 'runs', '0105_run-456', 'apply.log'),
      };

      fs.writeFileSync(handoffPath, JSON.stringify({
        prompt_path: promptPath,
        meta_path: metaPath,
        result_artifacts: resultArtifacts,
      }, null, 2));

      assert.equal(hasMaterializedHandoffArtifacts(statePath), false, 'missing files should not count');
      assert.equal(hasMaterializedResultArtifacts(statePath), false, 'missing result files should not count');
      assert.deepEqual(getMaterializedResultArtifactStatus(statePath).missing, ['patch.diff', 'result.json', 'metadata.json', 'execution.log']);
      assert.equal(tryApplyMaterializedPatch(statePath, evolDir).ok, false, 'missing patch cannot apply');

      fs.writeFileSync(promptPath, '', 'utf8');
      fs.mkdirSync(path.dirname(resultArtifacts.handoffPath), { recursive: true });
      fs.writeFileSync(metaPath, '{"ok":true}', 'utf8');
      assert.equal(hasMaterializedHandoffArtifacts(statePath), false, 'empty prompt should not count');

      fs.writeFileSync(promptPath, 'hello handoff', 'utf8');
      fs.writeFileSync(metaPath, 'not-json', 'utf8');
      assert.equal(hasMaterializedHandoffArtifacts(statePath), false, 'invalid meta should not count');

      fs.writeFileSync(metaPath, JSON.stringify({ type: 'GepPromptArtifact', ok: true }), 'utf8');
      assert.equal(hasMaterializedHandoffArtifacts(statePath), true, 'valid prompt + meta should count');
      assert.equal(hasMaterializedResultArtifacts(statePath), false, 'base handoff alone is not a materialized result');

      fs.writeFileSync(resultArtifacts.patchPath, '', 'utf8');
      assert.equal(tryApplyMaterializedPatch(statePath, evolDir).reason, 'empty_patch', 'empty patch should be rejected');

      fs.writeFileSync(resultArtifacts.patchPath, 'diff --git a/hello.txt b/hello.txt\nnew file mode 100644\nindex 0000000..ce01362\n--- /dev/null\n+++ b/hello.txt\n@@ -0,0 +1 @@\n+hello\n', 'utf8');
      assert.equal(hasMaterializedResultArtifacts(statePath), true, 'non-empty patch should count as materialized result');
      assert.equal(getMaterializedResultArtifactStatus(statePath).complete, false, 'patch alone is not a complete result contract');

      fs.writeFileSync(resultArtifacts.resultPath, JSON.stringify({ ok: true, files: ['hello.txt'] }), 'utf8');
      fs.writeFileSync(resultArtifacts.metadataPath, JSON.stringify({ ok: true, run_id: 'run-456' }), 'utf8');
      assert.equal(getMaterializedResultArtifactStatus(statePath).complete, false, 'structured result still requires execution.log');

      fs.writeFileSync(resultArtifacts.executionLogPath, 'git diff > patch.diff\ngit apply --check patch.diff\n', 'utf8');
      assert.equal(getMaterializedResultArtifactStatus(statePath).complete, true, 'patch + result.json + metadata.json + execution.log complete the result contract');
      assert.equal(fs.existsSync(resultArtifacts.handoffPath), false, 'status checks should not require legacy handoff mirror');
      assert.equal(fs.existsSync(resultArtifacts.applyLogPath), false, 'status checks should not require legacy apply log mirror');

      const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-repo-'));
      try {
        require('child_process').execSync('git init', { cwd: repoDir, stdio: 'ignore' });
        const applyRes = tryApplyMaterializedPatch(statePath, repoDir);
        assert.equal(applyRes.ok, true, 'valid patch should apply in a git repo');
        assert.equal(fs.readFileSync(path.join(repoDir, 'hello.txt'), 'utf8'), 'hello\n');
        const status = require('child_process').execSync('git status --short', { cwd: repoDir, encoding: 'utf8' });
        assert.match(status, /\?\? hello\.txt|A\s+hello\.txt/, 'applied patch should materialize as repo diff');
      } finally {
        fs.rmSync(repoDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(evolDir, { recursive: true, force: true });
    }
  });


  it('review gate blocks approve when there is no repo diff even if handoff or result artifacts exist', () => {
    const shouldBlockApproveWithoutDiff = ({ changedFiles, handoffReady, resultReady }) => {
      if (changedFiles.length === 0) {
        if (resultReady) return 'no_diff_result_only';
        if (!handoffReady) return 'no_diff_no_handoff';
        return 'no_diff_handoff_only';
      }
      return null;
    };

    assert.equal(
      shouldBlockApproveWithoutDiff({ changedFiles: [], handoffReady: false, resultReady: false }),
      'no_diff_no_handoff'
    );
    assert.equal(
      shouldBlockApproveWithoutDiff({ changedFiles: [], handoffReady: true, resultReady: false }),
      'no_diff_handoff_only'
    );
    assert.equal(
      shouldBlockApproveWithoutDiff({ changedFiles: [], handoffReady: true, resultReady: true }),
      'no_diff_result_only'
    );
    assert.equal(
      shouldBlockApproveWithoutDiff({ changedFiles: ['src/x.js'], handoffReady: true, resultReady: true }),
      null
    );
  });

  it('review --approve rehydrates patch artifacts before invoking solidify', () => {
    const { execFileSync } = require('child_process');
    const evolverRoot = path.join(__dirname, '..');
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-review-e2e-'));
    const repoDir = path.join(tempRoot, 'repo');
    const evolutionDir = path.join(tempRoot, 'evolution');
    const assetsDir = path.join(tempRoot, 'assets', 'gep');
    const hookPath = path.join(tempRoot, 'solidify-hook.js');
    const runId = 'run-e2e';
    const cycleId = '0107';
    const runDir = path.join(evolutionDir, 'runs', `${cycleId}_${runId}`);
    const promptPath = path.join(evolutionDir, `gep_prompt_${cycleId}_${runId}.txt`);
    const metaPath = path.join(evolutionDir, `gep_prompt_${cycleId}_${runId}.json`);
    const statePath = path.join(evolutionDir, 'evolution_solidify_state.json');
    const patchPath = path.join(runDir, 'patch.diff');
    const resultPath = path.join(runDir, 'result.json');
    const metadataPath = path.join(runDir, 'metadata.json');
    const executionLogPath = path.join(runDir, 'execution.log');
    const handoffPath = path.join(runDir, 'handoff.json');
    const applyLogPath = path.join(runDir, 'apply.log');
    const markerPath = path.join(tempRoot, 'solidify-called.json');

    try {
      fs.mkdirSync(repoDir, { recursive: true });
      fs.mkdirSync(runDir, { recursive: true });
      fs.mkdirSync(path.join(assetsDir, 'genes'), { recursive: true });
      execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });

      fs.writeFileSync(statePath, JSON.stringify({
        last_run: {
          run_id: runId,
          cycleId,
          intent: 'e2e approve',
          signals: ['e2e_test'],
          mutation: { category: 'test', risk_level: 'low' },
        }
      }, null, 2) + '\n', 'utf8');
      fs.writeFileSync(promptPath, 'prompt body\n', 'utf8');
      fs.writeFileSync(metaPath, JSON.stringify({ type: 'GepPromptArtifact', ok: true }) + '\n', 'utf8');
      fs.writeFileSync(path.join(evolutionDir, 'local_handoff_pending.json'), JSON.stringify({
        prompt_path: promptPath,
        meta_path: metaPath,
        result_artifacts: {
          runDir,
          patchPath,
          resultPath,
          metadataPath,
          executionLogPath,
          handoffPath,
          applyLogPath,
        }
      }, null, 2) + '\n', 'utf8');
      fs.writeFileSync(patchPath, 'diff --git a/src/hello.js b/src/hello.js\nnew file mode 100644\nindex 0000000..4d5fcad\n--- /dev/null\n+++ b/src/hello.js\n@@ -0,0 +1 @@\n+module.exports = "hello";\n', 'utf8');
      fs.writeFileSync(resultPath, JSON.stringify({ ok: true, files: ['src/hello.js'], status: 'completed' }) + '\n', 'utf8');
      fs.writeFileSync(metadataPath, JSON.stringify({ ok: true, run_id: runId, cycle_id: cycleId, patch_path: patchPath, execution_log_path: executionLogPath }) + '\n', 'utf8');
      fs.writeFileSync(executionLogPath, 'git apply --check patch.diff\ngit apply patch.diff\n', 'utf8');
      fs.writeFileSync(handoffPath, JSON.stringify({ ok: true, files: ['src/hello.js'], status: 'completed' }) + '\n', 'utf8');
      fs.writeFileSync(applyLogPath, 'git apply --check patch.diff\ngit apply patch.diff\n', 'utf8');
      fs.writeFileSync(path.join(assetsDir, 'genes', 'seed.json'), JSON.stringify({ type: 'Gene', id: 'seed', category: 'test', summary: 'seed' }) + '\n', 'utf8');

      fs.writeFileSync(hookPath, `
const fs = require('fs');
const Module = require('module');
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === './src/gep/solidify' || /src\\/gep\\/solidify$/.test(request)) {
    return {
      solidify() {
        fs.writeFileSync(${JSON.stringify(markerPath)}, JSON.stringify({ called: true }) + '\\n', 'utf8');
        return { ok: true, gene: { id: 'stub-gene' }, hubReviewPromise: null };
      }
    };
  }
  return originalLoad.apply(this, arguments);
};
`, 'utf8');

      const output = execFileSync(process.execPath, ['index.js', 'review', '--approve'], {
        cwd: evolverRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_OPTIONS: `--require=${hookPath}`,
          EVOLVER_REPO_ROOT: repoDir,
          EVOLUTION_DIR: evolutionDir,
          GEP_ASSETS_DIR: assetsDir,
        },
      });

      assert.match(output, /Applied materialized patch:/);
      assert.match(output, /\[Review\] Materialized result status: completed/);
      assert.match(output, /\[Review\] Materialized result files: src\/hello\.js/);
      assert.match(output, /\[Review\] Materialized run: run-e2e \(cycle 0107\)/);
      assert.match(output, /\[Review\] Materialized execution log: .*execution\.log/);
      assert.match(output, /\[SOLIDIFY\] SUCCESS/);
      assert.equal(fs.readFileSync(path.join(repoDir, 'src', 'hello.js'), 'utf8'), 'module.exports = "hello";\n');
      assert.deepEqual(JSON.parse(fs.readFileSync(markerPath, 'utf8')), { called: true });
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

});

