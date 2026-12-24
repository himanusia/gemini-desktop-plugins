#!/usr/bin/env node
/**
 * gemini-desktop-ctl-acp — Standalone ACP (Agent Client Protocol) JSON-RPC 2.0 stdio plugin
 * for gemini-desktop-ctl. Enables connecting Gemini Desktop to ACP clients such as Orca Native Chat.
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const VERSION = '0.1.0';
const DEFAULT_GDC_BIN = process.env.GEMINI_CTL_BIN || path.join(os.homedir(), '.local', 'bin', 'gemini-desktop-ctl');

function defaultRunGdc(args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      PATH: `/opt/homebrew/bin:${path.join(os.homedir(), '.local', 'bin')}:/usr/local/bin:/usr/bin:/bin`,
    };
    execFile(DEFAULT_GDC_BIN, args, { encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || stdout || err.message).trim()));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

export function extractPromptText(promptBlocks) {
  if (typeof promptBlocks === 'string') return promptBlocks;
  if (!Array.isArray(promptBlocks)) return '';
  const parts = [];
  for (const item of promptBlocks) {
    if (!item) continue;
    if (typeof item === 'string') parts.push(item);
    else if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
    else if (item.type === 'resource' && item.resource?.text) parts.push(item.resource.text);
    else if (item.type === 'resource_link' && item.uri) parts.push(`[File: ${item.uri}]`);
  }
  return parts.join('\n').trim();
}

export class GeminiDesktopAcpServer {
  constructor({ runGdc = defaultRunGdc, send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n') } = {}) {
    this.runGdc = runGdc;
    this.send = send;
    this.sessions = new Map(); // sessionId -> { id, chatTitle, cwd, isNew, cancelled }
  }

  notify(method, params) {
    this.send({ jsonrpc: '2.0', method, params });
  }

  respond(id, result) {
    this.send({ jsonrpc: '2.0', id, result });
  }

  respondError(id, code, message) {
    this.send({ jsonrpc: '2.0', id, error: { code, message } });
  }

  async handleRequest(msg) {
    const { id, method, params = {} } = msg;

    if (method === 'initialize') {
      return this.respond(id, {
        protocolVersion: Number(params.protocolVersion || 1),
        agentInfo: {
          name: 'gemini-desktop-acp',
          title: 'Gemini Desktop (via gemini-desktop-ctl)',
          version: VERSION,
        },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: false, audio: false, embeddedContext: true },
        },
        authMethods: [],
      });
    }

    if (method === 'authenticate') {
      return this.respond(id, {});
    }

    if (method === 'session/new') {
      const sessionId = `gdc_${crypto.randomBytes(6).toString('hex')}`;
      this.sessions.set(sessionId, {
        id: sessionId,
        chatTitle: null,
        cwd: params.cwd || process.cwd(),
        isNew: true,
        cancelled: false,
      });
      return this.respond(id, {
        sessionId,
        modes: {
          currentModeId: 'task',
          availableModes: [
            { id: 'task', name: 'Task', description: 'Gemini Desktop Task mode' },
            { id: 'chat', name: 'Chat', description: 'Gemini Desktop Chat mode' },
          ],
        },
      });
    }

    if (method === 'session/load') {
      const sessionId = params.sessionId || `gdc_${crypto.randomBytes(6).toString('hex')}`;
      if (!this.sessions.has(sessionId)) {
        this.sessions.set(sessionId, {
          id: sessionId,
          chatTitle: params.sessionId || null,
          cwd: params.cwd || process.cwd(),
          isNew: false,
          cancelled: false,
        });
      }
      return this.respond(id, { sessionId });
    }

    if (method === 'session/cancel') {
      const sess = this.sessions.get(params.sessionId);
      if (sess) sess.cancelled = true;
      if (id !== undefined) this.respond(id, {});
      return;
    }

    if (method === 'session/prompt') {
      const sess = this.sessions.get(params.sessionId);
      if (!sess) {
        return this.respondError(id, -32602, `Unknown sessionId: ${params.sessionId}`);
      }
      sess.cancelled = false;
      const text = extractPromptText(params.prompt);
      if (!text) {
        return this.respond(id, { stopReason: 'end_turn' });
      }

      try {
        let replyText = '';
        if (sess.isNew) {
          const raw = await this.runGdc(['send', '--new-chat', '--wait', '--timeout', '180000', '--json', text], 200000);
          const data = JSON.parse(raw);
          sess.isNew = false;
          if (data.windowTitle) {
            sess.chatTitle = data.windowTitle.replace(/^Gemini\s+[—-]\s+/i, '').trim();
          }
          if (data.status === 'awaiting_approval') {
            const labels = (data.approval?.buttons || []).map((b) => b.label).join(', ');
            replyText = `[Gemini Desktop awaiting approval: ${labels || 'Allow'}]`;
          } else {
            replyText = data.reply || `(Gemini Desktop status: ${data.status || 'completed'})`;
          }
        } else {
          const to = sess.chatTitle ? ['--to', sess.chatTitle] : [];
          const raw = await this.runGdc(['send', ...to, '--wait', '--timeout', '180000', '--json', text], 270000);
          const data = JSON.parse(raw);
          if (data.chatTitle) sess.chatTitle = data.chatTitle; // Gemini may have renamed it
          if (data.status === 'awaiting_approval') {
            const labels = (data.approval?.buttons || []).map((b) => b.label).join(', ');
            replyText = `[Gemini Desktop awaiting approval: ${labels || 'Allow'}]`;
          } else {
            replyText = data.reply || `(Gemini Desktop status: ${data.status || 'completed'})`;
          }
        }

        if (sess.cancelled) {
          return this.respond(id, { stopReason: 'cancelled' });
        }

        this.notify('session/update', {
          sessionId: sess.id,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: replyText },
          },
        });
        return this.respond(id, { stopReason: 'end_turn' });
      } catch (err) {
        this.notify('session/update', {
          sessionId: sess.id,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: `Error talking to Gemini Desktop: ${err.message}` },
          },
        });
        return this.respond(id, { stopReason: 'end_turn' });
      }
    }

    if (id !== undefined) {
      return this.respondError(id, -32601, `Method not found: ${method}`);
    }
  }
}

async function main() {
  const argv = process.argv.slice(2);
  // Ignore leading "acp" arg when invoked via an Orca slot like `hermes acp`
  const flags = argv[0] === 'acp' ? argv.slice(1) : argv;

  if (flags.includes('--version') || flags.includes('-v')) {
    console.log(`gemini-desktop-ctl-acp ${VERSION}`);
    process.exit(0);
  }
  if (flags.includes('--check')) {
    try {
      const raw = await defaultRunGdc(['status', '--json'], 20000);
      const data = JSON.parse(raw);
      console.log(JSON.stringify({ ok: Boolean(data.ok), activeChat: data.activeChat?.title || null }));
      process.exit(0);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  }

  const server = new GeminiDesktopAcpServer();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      server.handleRequest(msg).catch((err) => {
        if (msg.id !== undefined) server.respondError(msg.id, -32603, err.message);
      });
    } catch {
      // Ignore malformed lines
    }
  });
}

if (process.argv[1] && import.meta.url === `file://${fs.realpathSync(process.argv[1])}`) {
  main();
}
