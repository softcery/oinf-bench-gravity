// Agent CLI of the swarm: one pi turn, printed as {"session_id", "result"}.
// Usage: node scripts/swarm-agent.mjs [pi args] PROMPT
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
const prompt = args.pop();
if (!prompt) fail('no prompt');

if (!existsSync('node_modules/.bin/pi')) {
  const install = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { stdio: ['ignore', 2, 2] });
  if (install.status !== 0) fail('npm ci failed');
}

const pi = spawn('npm', ['run', '--silent', 'agent', '--', '--mode', 'json', ...args, '-p', prompt], {
  stdio: ['ignore', 'pipe', 'inherit'],
});

let sessionId = '';
let last = null;
let buffer = '';
pi.stdout.setEncoding('utf8');
pi.stdout.on('data', (chunk) => {
  buffer += chunk;
  let end = buffer.indexOf('\n');
  while (end >= 0) {
    take(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    end = buffer.indexOf('\n');
  }
});

pi.on('close', (code) => {
  take(buffer);
  if (!sessionId) fail(`pi exited ${code} with no session`);
  if (!last || last.stopReason === 'error') fail(last?.errorMessage ?? `pi exited ${code} with no reply`);
  const result = last.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
  process.stdout.write(`${JSON.stringify({ session_id: sessionId, result })}\n`);
  process.exit(code ?? 1);
});

function take(line) {
  if (!line.trim()) return;
  const event = JSON.parse(line);
  if (event.type === 'session') sessionId = event.id;
  if (event.type === 'message_end' && event.message?.role === 'assistant') last = event.message;
}

function fail(reason) {
  process.stderr.write(`swarm-agent: ${reason}\n`);
  process.exit(1);
}
