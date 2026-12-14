// Agent CLI of the swarm: one pi turn, printed as {"session_id", "result"}.
// A turn that ends with no text, or at the token limit, gets a nudge in the same session, up to NUDGES times.
// Usage: node scripts/swarm-agent.mjs [pi args] PROMPT
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const NUDGES = 2;
const NUDGE = 'Your last turn ended with no reply. Continue the task: make the changes with tool calls.';

const args = process.argv.slice(2);
const prompt = args.pop();
if (!prompt) fail('no prompt');

if (!existsSync('node_modules/.bin/pi')) {
  const install = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { stdio: ['ignore', 2, 2] });
  if (install.status !== 0) fail('npm ci failed');
}

const fresh = args.filter((arg, index) => arg !== '--session' && args[index - 1] !== '--session');
let turn = await pi([...args, '-p', prompt]);
for (let nudge = 1; !complete(turn.last); nudge++) {
  const ended = `turn ended with ${turn.last.stopReason} and no full reply`;
  if (nudge > NUDGES) fail(`${ended}, after ${NUDGES} nudges`);
  process.stderr.write(`swarm-agent: ${ended}, nudge ${nudge}\n`);
  turn = await pi([...fresh, '--session', turn.sessionId, '-p', NUDGE]);
}
process.stdout.write(`${JSON.stringify({ session_id: turn.sessionId, result: text(turn.last) })}\n`);
process.exit(turn.code ?? 1);

/** One pi run: its session id, its last assistant message and its exit code. Fails on no session or an error. */
function pi(piArgs) {
  const child = spawn('npm', ['run', '--silent', 'agent', '--', '--mode', 'json', ...piArgs], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let sessionId = '';
  let last = null;
  let buffer = '';
  const take = (line) => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === 'session') sessionId = event.id;
    if (event.type === 'message_end' && event.message?.role === 'assistant') last = event.message;
  };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let end = buffer.indexOf('\n');
    while (end >= 0) {
      take(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      end = buffer.indexOf('\n');
    }
  });
  return new Promise((resolve) => {
    child.on('close', (code) => {
      take(buffer);
      if (!sessionId) fail(`pi exited ${code} with no session`);
      if (!last || last.stopReason === 'error') fail(last?.errorMessage ?? `pi exited ${code} with no reply`);
      resolve({ sessionId, last, code });
    });
  });
}

function complete(message) {
  return message.stopReason !== 'length' && text(message).trim() !== '';
}

function text(message) {
  return message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

function fail(reason) {
  process.stderr.write(`swarm-agent: ${reason}\n`);
  process.exit(1);
}
