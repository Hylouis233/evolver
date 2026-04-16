const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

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
  it('returns false when EVOLVE_BRIDGE unset and no OPENCLAW_WORKSPACE', () => {
    delete process.env.EVOLVE_BRIDGE;
    delete process.env.OPENCLAW_WORKSPACE;
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), false);
  });

  it('returns true when EVOLVE_BRIDGE unset but OPENCLAW_WORKSPACE is set', () => {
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

  it('returns false for EVOLVE_BRIDGE="" (empty string) without OPENCLAW_WORKSPACE', () => {
    process.env.EVOLVE_BRIDGE = '';
    delete process.env.OPENCLAW_WORKSPACE;
    const { determineBridgeEnabled } = freshRequire('../src/evolve');
    assert.equal(determineBridgeEnabled(), false);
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

  it('standalone mode: bridge off', () => {
    assert.equal(runBridgeCheck({}), 'false');
  });

  it('OpenClaw mode: bridge on', () => {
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
      const expectedExecutor = {
        version: 1,
        kind: 'gep_handoff',
        prompt_artifact: {
          path: artifact.promptPath,
          meta_path: artifact.metaPath,
        },
      };

      assert.deepEqual(artifact.executor, expectedExecutor);
      assert.deepEqual(sidecar.executor, expectedExecutor);
      assert.equal(sidecar.prompt_path, artifact.promptPath);
      assert.equal(sidecar.meta.source, 'test');
      assert.equal(fs.readFileSync(artifact.promptPath, 'utf8'), 'Hello from GEP');
    } finally {
      fs.rmSync(memoryDir, { recursive: true, force: true });
    }
  });
});
