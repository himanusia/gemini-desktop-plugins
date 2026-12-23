#!/usr/bin/env node
/**
 * gemini-desktop-ctl-tui — Standalone interactive Terminal UI plugin for gemini-desktop-ctl.
 * Works inside Orca terminal panes, macOS Terminal, Ghostty, tmux, or SSH.
 */
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const VERSION = '0.1.0';
const GDC_BIN = process.env.GEMINI_CTL_BIN || path.join(os.homedir(), '.local', 'bin', 'gemini-desktop-ctl');

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
};

function runGdc(args, timeoutMs = 120000) {
  const env = {
    ...process.env,
    PATH: `/opt/homebrew/bin:${path.join(os.homedir(), '.local', 'bin')}:/usr/local/bin:/usr/bin:/bin`,
  };
  return execFileSync(GDC_BIN, args, { encoding: 'utf8', timeout: timeoutMs, env }).trim();
}

function runGdcJson(args, timeoutMs = 120000) {
  const raw = runGdc([...args, '--json'], timeoutMs);
  return JSON.parse(raw);
}

function printHelp() {
  console.log(`
${C.bold}${C.cyan}Gemini Desktop TUI${C.reset} (v${VERSION}) — plugin for gemini-desktop-ctl

${C.bold}Commands:${C.reset}
  ${C.cyan}/chats${C.reset}                 List sidebar chats (numbered)
  ${C.cyan}/use <num|name>${C.reset}        Switch active Gemini Desktop session
  ${C.cyan}/new <prompt>${C.reset}          Spawn a new Task session and wait
  ${C.cyan}/read${C.reset}                  Show last assistant reply in current session
  ${C.cyan}/status${C.reset}                Show live status, model, and approval flag
  ${C.cyan}/model [name]${C.reset}          List models or switch (helium, neon, carbon)
  ${C.cyan}/acc${C.reset}                   Approve pending Allow/Izinkan prompt
  ${C.cyan}/help${C.reset}                  Show this help
  ${C.cyan}/quit${C.reset}                  Exit TUI
  ${C.dim}<any text>${C.reset}             Send prompt to current session and print reply
`);
}

function printStatusBanner(status) {
  const title = status.activeChat?.title || status.window?.title || 'Gemini';
  const model = status.currentModel || '-';
  const busy = status.generating ? `${C.yellow}GENERATING${C.reset}` : `${C.green}READY${C.reset}`;
  const flag = status.approvalPending ? ` ${C.red}${C.bold}[APPROVAL PENDING - type /acc]${C.reset}` : '';
  console.log(`${C.bold}${C.cyan}● ${title}${C.reset} ${C.dim}(${model})${C.reset} [${busy}]${flag}`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--version') || argv.includes('-v')) {
    console.log(`gemini-desktop-ctl-tui ${VERSION}`);
    process.exit(0);
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    process.exit(0);
  }

  let cachedChats = [];
  try {
    const st = runGdcJson(['status'], 20000);
    printStatusBanner(st);
  } catch (err) {
    console.error(`${C.red}Warning: could not connect to Gemini Desktop: ${err.message}${C.reset}`);
  }
  console.log(`${C.dim}Type a prompt to chat, or /help for commands.${C.reset}\n`);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `${C.magenta}gemini>${C.reset} `,
  });

  rl.prompt();

  rl.on('line', async (rawLine) => {
    const line = rawLine.trim();
    if (!line) {
      rl.prompt();
      return;
    }

    try {
      if (line === '/quit' || line === '/exit') {
        rl.close();
        return;
      }
      if (line === '/help') {
        printHelp();
      } else if (line === '/status') {
        printStatusBanner(runGdcJson(['status'], 20000));
      } else if (line === '/chats') {
        const res = runGdcJson(['list-chats'], 20000);
        cachedChats = res.chats || [];
        cachedChats.slice(0, 20).forEach((c, i) => {
          const mark = c.selected ? `${C.green}*${C.reset}` : ' ';
          const prog = c.inProgress ? ` ${C.yellow}[In progress]${C.reset}` : '';
          console.log(` ${mark} ${String(i + 1).padStart(2, ' ')}. ${c.title}${prog}`);
        });
      } else if (line.startsWith('/use ')) {
        const q = line.slice(5).trim();
        let target = q;
        if (/^\d+$/.test(q) && cachedChats[Number(q) - 1]) {
          target = cachedChats[Number(q) - 1].title;
        }
        const res = runGdcJson(['switch-chat', target], 30000);
        console.log(`${C.green}Switched to:${C.reset} ${res.switchedTo}`);
      } else if (line === '/read') {
        const res = runGdcJson(['read-reply'], 20000);
        console.log(`\n${res.reply?.text || '(no assistant reply found)'}\n`);
      } else if (line === '/acc') {
        const res = runGdcJson(['approve', '--yes'], 30000);
        console.log(`${C.green}Approved:${C.reset} ${res.clicked?.label || 'Allow'} in ${res.windowTitle}`);
      } else if (line === '/model' || line.startsWith('/model ')) {
        const name = line.slice(6).trim();
        if (!name) {
          const res = runGdcJson(['list-models'], 25000);
          console.log(`Current: ${C.bold}${res.currentModel}${C.reset}`);
          for (const m of res.models || []) {
            console.log(` ${m.selected ? '*' : ' '} ${m.name} — ${m.description}`);
          }
        } else {
          const res = runGdcJson(['set-model', name], 25000);
          console.log(`${C.green}Model set to:${C.reset} ${res.currentModel}`);
        }
      } else if (line.startsWith('/new ')) {
        const prompt = line.slice(5).trim();
        console.log(`${C.dim}Spawning new Task session...${C.reset}`);
        const res = runGdcJson(['spawn', prompt], 60000);
        console.log(`${C.green}Started:${C.reset} ${res.agent?.chatTitle || 'new session'} (${res.agent?.status})`);
      } else {
        console.log(`${C.dim}Sending & waiting for Gemini Desktop...${C.reset}`);
        const res = runGdcJson(['send', '--wait', '--timeout', '180000', line], 200000);
        if (res.status === 'awaiting_approval') {
          const btns = (res.approval?.buttons || []).map((b) => b.label).join(', ');
          console.log(`${C.red}${C.bold}Approval required:${C.reset} [${btns}] — type ${C.cyan}/acc${C.reset} to approve.`);
        } else if (res.reply) {
          console.log(`\n${res.reply}\n`);
        } else {
          console.log(`${C.yellow}Status:${C.reset} ${res.status || 'done'}`);
        }
      }
    } catch (err) {
      console.error(`${C.red}Error:${C.reset} ${err.message}`);
    }
    rl.prompt();
  });

  rl.on('close', () => process.exit(0));
}

main();
