import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GeminiDesktopAcpServer, extractPromptText } from '../acp/bin/gemini-desktop-ctl-acp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('extractPromptText extracts text and resource blocks cleanly', () => {
  assert.equal(
    extractPromptText([
      { type: 'text', text: 'Hello' },
      { type: 'resource_link', uri: 'file:///tmp/a.txt' },
    ]),
    'Hello\n[File: file:///tmp/a.txt]'
  );
});

test('GeminiDesktopAcpServer handles initialize -> session/new -> session/prompt -> session/update', async () => {
  const sent = [];
  const calls = [];
  const server = new GeminiDesktopAcpServer({
    send: (obj) => sent.push(obj),
    runGdc: async (args) => {
      calls.push(args);
      if (args[0] === 'send') {
        return JSON.stringify({
          ok: true,
          status: 'completed',
          windowTitle: 'Gemini — Test Session',
          reply: 'Hello from Gemini Desktop!',
        });
      }
      return JSON.stringify({ ok: true });
    },
  });

  await server.handleRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } });
  assert.equal(sent[0].id, 1);
  assert.equal(sent[0].result.agentInfo.name, 'gemini-desktop-acp');

  await server.handleRequest({ jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd: '/tmp' } });
  const sessionId = sent[1].result.sessionId;
  assert.ok(sessionId.startsWith('gdc_'));

  await server.handleRequest({
    jsonrpc: '2.0',
    id: 3,
    method: 'session/prompt',
    params: { sessionId, prompt: [{ type: 'text', text: 'Say hi' }] },
  });

  const updateMsg = sent.find((m) => m.method === 'session/update');
  const promptResp = sent.find((m) => m.id === 3);
  assert.equal(updateMsg.params.update.content.text, 'Hello from Gemini Desktop!');
  assert.equal(promptResp.result.stopReason, 'end_turn');
  assert.ok(calls[0].includes('--new-chat'));
});

test('TUI and ACP binaries respond cleanly to --version', () => {
  const tuiV = execFileSync(process.execPath, [path.join(ROOT, 'tui/bin/gemini-desktop-ctl-tui.mjs'), '--version'], {
    encoding: 'utf8',
  }).trim();
  const acpV = execFileSync(process.execPath, [path.join(ROOT, 'acp/bin/gemini-desktop-ctl-acp.mjs'), '--version'], {
    encoding: 'utf8',
  }).trim();
  assert.match(tuiV, /^gemini-desktop-ctl-tui 0\./);
  assert.match(acpV, /^gemini-desktop-ctl-acp 0\./);
});
