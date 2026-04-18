const fs = require('fs');
const path = require('path');

function ensureDir(dir) {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch (e) {}
}

function nowIso() {
  return new Date().toISOString();
}

function clip(text, maxChars) {
  const s = String(text || '');
  const n = Number(maxChars);
  if (!Number.isFinite(n) || n <= 0) return s;
  if (s.length <= n) return s;
  return s.slice(0, Math.max(0, n - 40)) + '\n...[TRUNCATED]...\n';
}

function buildResultArtifactPaths({ memoryDir, cycleId, runId }) {
  const dir = String(memoryDir || '').trim();
  if (!dir) throw new Error('bridge: missing memoryDir');
  const safeCycle = String(cycleId || 'cycle').replace(/[^a-zA-Z0-9_\-#]/g, '_');
  const safeRun = String(runId || Date.now()).replace(/[^a-zA-Z0-9_\-]/g, '_');
  const runDir = path.join(dir, 'runs', `${safeCycle}_${safeRun}`);
  return {
    runDir,
    patchPath: path.join(runDir, 'patch.diff'),
    resultPath: path.join(runDir, 'result.json'),
    metadataPath: path.join(runDir, 'metadata.json'),
    executionLogPath: path.join(runDir, 'execution.log'),
    handoffPath: path.join(runDir, 'handoff.json'),
    applyLogPath: path.join(runDir, 'apply.log'),
  };
}

function buildResultArtifactInstructions(resultArtifacts) {
  if (!resultArtifacts || typeof resultArtifacts !== 'object') return '';
  const patchPath = String(resultArtifacts.patchPath || '').trim();
  const resultPath = String(resultArtifacts.resultPath || '').trim();
  const metadataPath = String(resultArtifacts.metadataPath || '').trim();
  const executionLogPath = String(resultArtifacts.executionLogPath || '').trim();
  const handoffPath = String(resultArtifacts.handoffPath || '').trim();
  const applyLogPath = String(resultArtifacts.applyLogPath || '').trim();
  const runDir = String(resultArtifacts.runDir || '').trim();
  if (!patchPath && !resultPath && !metadataPath && !executionLogPath && !handoffPath && !applyLogPath) return '';

  return [
    '[OPENCLAW_RESULT_ARTIFACTS]',
    'You must materialize your implementation result into files before finishing this task.',
    runDir ? `Run directory: ${runDir}` : null,
    patchPath ? `Required patch file: ${patchPath}` : null,
    resultPath ? `Required result receipt: ${resultPath}` : null,
    metadataPath ? `Required metadata receipt: ${metadataPath}` : null,
    executionLogPath ? `Required execution log: ${executionLogPath}` : null,
    handoffPath ? `Compatibility handoff receipt: ${handoffPath}` : null,
    applyLogPath ? `Compatibility apply log: ${applyLogPath}` : null,
    'Minimum contract:',
    '- Write a non-empty unified diff to patch.diff for every repo change you want the parent to rehydrate.',
    '- Write result.json with the structured completion result for this run.',
    '- Write metadata.json with run/cycle identifiers and artifact pointers.',
    '- Write execution.log capturing the exact execution / validation steps you ran.',
    '- Also mirror compatibility artifacts to handoff.json and apply.log for legacy consumers.',
    'Do not finish with prose only. The parent reviewer validates these files, not just your chat response.',
    '[/OPENCLAW_RESULT_ARTIFACTS]',
  ].filter(Boolean).join('\n');
}

function buildExecutorHandoff({ path: promptArtifactPath, metaPath, resultArtifacts }) {
  return {
    version: 1,
    kind: 'gep_handoff',
    prompt_artifact: {
      path: promptArtifactPath,
      meta_path: metaPath,
    },
    result_artifacts: resultArtifacts && typeof resultArtifacts === 'object' ? resultArtifacts : null,
  };
}

function materializeResultArtifacts({ resultArtifacts, patch, handoff, applyLog }) {
  if (!resultArtifacts || typeof resultArtifacts !== 'object') {
    throw new Error('bridge: missing resultArtifacts');
  }
  const patchPath = String(resultArtifacts.patchPath || '').trim();
  const resultPath = String(resultArtifacts.resultPath || '').trim();
  const metadataPath = String(resultArtifacts.metadataPath || '').trim();
  const executionLogPath = String(resultArtifacts.executionLogPath || '').trim();
  const handoffPath = String(resultArtifacts.handoffPath || '').trim();
  const applyLogPath = String(resultArtifacts.applyLogPath || '').trim();
  const runDir = String(resultArtifacts.runDir || '').trim();
  if (!patchPath || !resultPath || !metadataPath || !executionLogPath || !handoffPath || !applyLogPath) {
    throw new Error('bridge: incomplete resultArtifacts');
  }

  if (runDir) ensureDir(runDir);
  [patchPath, resultPath, metadataPath, executionLogPath, handoffPath, applyLogPath]
    .map((p) => path.dirname(p))
    .forEach((dir) => ensureDir(dir));

  const patchText = String(patch || '');
  if (!patchText.trim()) throw new Error('bridge: empty patch');
  fs.writeFileSync(patchPath, patchText, 'utf8');

  const applyLogText = Array.isArray(applyLog)
    ? applyLog.map(line => String(line)).join('\n')
    : String(applyLog || '');
  if (!applyLogText.trim()) throw new Error('bridge: empty applyLog');
  const normalizedApplyLog = applyLogText.endsWith('\n') ? applyLogText : applyLogText + '\n';
  fs.writeFileSync(executionLogPath, normalizedApplyLog, 'utf8');
  fs.writeFileSync(applyLogPath, normalizedApplyLog, 'utf8');

  const baseReceipt = handoff && typeof handoff === 'object'
    ? { ...handoff }
    : {};
  const resultReceipt = {
    ...baseReceipt,
    status: baseReceipt.status || 'completed',
    summary: baseReceipt.summary || 'materialized by bridge helper',
    patch_path: patchPath,
    metadata_path: metadataPath,
    execution_log_path: executionLogPath,
    apply_log_path: applyLogPath,
    handoff_path: handoffPath,
    run_dir: runDir || baseReceipt.run_dir || path.dirname(patchPath),
    materialized_at: baseReceipt.materialized_at || nowIso(),
  };
  fs.writeFileSync(resultPath, JSON.stringify(resultReceipt, null, 2) + '\n', 'utf8');

  const metadataReceipt = {
    ok: true,
    status: resultReceipt.status,
    run_id: baseReceipt.run_id || null,
    cycle_id: baseReceipt.cycle_id || null,
    patch_path: patchPath,
    result_path: resultPath,
    metadata_path: metadataPath,
    execution_log_path: executionLogPath,
    apply_log_path: applyLogPath,
    handoff_path: handoffPath,
    run_dir: resultReceipt.run_dir,
    materialized_at: resultReceipt.materialized_at,
  };
  fs.writeFileSync(metadataPath, JSON.stringify(metadataReceipt, null, 2) + '\n', 'utf8');

  const compatibilityReceipt = {
    ...resultReceipt,
    metadata_path: metadataPath,
    execution_log_path: executionLogPath,
  };
  fs.writeFileSync(handoffPath, JSON.stringify(compatibilityReceipt, null, 2) + '\n', 'utf8');

  return {
    patchPath,
    resultPath,
    metadataPath,
    executionLogPath,
    handoffPath,
    applyLogPath,
    receipt: resultReceipt,
    metadata: metadataReceipt,
  };
}

function writePromptArtifact({ memoryDir, cycleId, runId, prompt, meta }) {
  const dir = String(memoryDir || '').trim();
  if (!dir) throw new Error('bridge: missing memoryDir');
  ensureDir(dir);
  const safeCycle = String(cycleId || 'cycle').replace(/[^a-zA-Z0-9_\-#]/g, '_');
  const safeRun = String(runId || Date.now()).replace(/[^a-zA-Z0-9_\-]/g, '_');
  const base = `gep_prompt_${safeCycle}_${safeRun}`;
  const promptPath = path.join(dir, base + '.txt');
  const metaPath = path.join(dir, base + '.json');
  const resultArtifacts = buildResultArtifactPaths({ memoryDir: dir, cycleId: safeCycle, runId: safeRun });
  const promptText = String(prompt || '') + (buildResultArtifactInstructions(resultArtifacts) ? `\n${buildResultArtifactInstructions(resultArtifacts)}` : '');

  fs.writeFileSync(promptPath, promptText, 'utf8');
  const executor = buildExecutorHandoff({ path: promptPath, metaPath, resultArtifacts });
  fs.writeFileSync(
    metaPath,
    JSON.stringify(
      {
        type: 'GepPromptArtifact',
        at: nowIso(),
        cycle_id: cycleId || null,
        run_id: runId || null,
        prompt_path: promptPath,
        result_artifacts: resultArtifacts,
        executor,
        meta: meta && typeof meta === 'object' ? meta : null,
      },
      null,
      2
    ) + '\n',
    'utf8'
  );

  return { promptPath, metaPath, executor, resultArtifacts };
}


function renderSessionsSpawnCall({ task, agentId, label, cleanup, executor }) {
  const t = String(task || '').trim();
  if (!t) throw new Error('bridge: missing task');
  const l = String(label || 'gep_bridge');
  const c = cleanup ? String(cleanup) : 'delete';

  const payload = { task: t, cleanup: c, label: l };
  const a = String(agentId || '').trim();
  if (a) payload.agentId = a;
  if (executor && typeof executor === 'object') payload.executor = executor;

  // Output valid JSON so wrappers can parse with JSON.parse (not regex).
  // The wrapper uses lastIndexOf('sessions_spawn(') + JSON.parse to extract the task.
  return `sessions_spawn(${JSON.stringify(payload)})`;
}

module.exports = {
  buildResultArtifactPaths,
  buildResultArtifactInstructions,
  buildExecutorHandoff,
  clip,
  materializeResultArtifacts,
  writePromptArtifact,
  renderSessionsSpawnCall,
};


