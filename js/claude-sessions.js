#!/usr/bin/env qjsm
/* claude-sessions: list and filter the sessions in ~/.claude/projects.
 *
 * ```sh
 * qjsm claude-sessions.js --older 30 --ids | xargs -n1 claude rm
 * ```
 *
 * Runs unchanged on qjsm and bun (node works too). Never deletes:
 * `--ids` prints one session id per line for `claude rm`.
 */
import * as fs from 'fs';
import process from 'process';

const HELP = `usage: claude-sessions.js [options]
  -p, --project S   project dir name or cwd contains S
  -g, --grep RE     title, first prompt or id matches RE (case-insensitive)
      --older DAYS  last modified more than DAYS days ago
      --newer DAYS  last modified less than DAYS days ago
      --min-size KB   at least KB kilobytes
      --max-size KB   at most KB kilobytes
      --max-msgs N  at most N user prompts (find empty sessions)
  -s, --sort KEY    date (default), size, project, msgs
  -r, --reverse     reverse the order
  -n, --limit N     show only the first N
      --ids         print only the session ids, one per line
      --json        print records as JSON
      --dir PATH    projects dir (default ~/.claude/projects)
  -v, --verbose     print each file being scanned to stderr
`;

const DAY = 86400000;

/* parses argv into an options object; exits on an unknown option.
 *
 *   Array  argv  arguments after the script name
 *
 *   returns  { project, grep, older, newer, ... }
 */
function parseArgs(argv) {
  const o = { sort: 'date' };
  const val = (i, name) => {
    if(i + 1 >= argv.length) fail(`missing value for ${name}`);
    return argv[i + 1];
  };
  const num = (i, name) => {
    const n = Number(val(i, name));
    if(Number.isNaN(n)) fail(`not a number: ${argv[i + 1]}`);
    return n;
  };

  for(let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '-h': case '--help': process.stdout.write(HELP); process.exit(0); break;
      case '-p': case '--project': o.project = val(i++, a); break;
      case '-g': case '--grep': o.grep = new RegExp(val(i++, a), 'i'); break;
      case '--older': o.older = num(i++, a); break;
      case '--newer': o.newer = num(i++, a); break;
      case '--min-size': o.minSize = num(i++, a) * 1024; break;
      case '--max-size': o.maxSize = num(i++, a) * 1024; break;
      case '--max-msgs': o.maxMsgs = num(i++, a); break;
      case '-s': case '--sort': o.sort = val(i++, a); break;
      case '-r': case '--reverse': o.reverse = true; break;
      case '-n': case '--limit': o.limit = num(i++, a); break;
      case '--ids': o.ids = true; break;
      case '--json': o.json = true; break;
      case '--dir': o.dir = val(i++, a); break;
      case '-v': case '--verbose': o.verbose = true; break;
      default: fail(`unknown option: ${a}`);
    }
  }
  return o;
}

function fail(msg) {
  process.stderr.write(`claude-sessions: ${msg}\n${HELP}`);
  process.exit(2);
}

/* text of the first plain prompt in a user message, or ''.
 * Skips harness lines such as <local-command-caveat>.
 */
function promptText(msg) {
  let c = msg && msg.content;
  if(Array.isArray(c)) c = c.filter(p => p && p.type == 'text').map(p => p.text).join(' ');
  return typeof c == 'string' && !c.trimStart().startsWith('<') ? c : '';
}

/* reads one session file into a record.
 *
 *   string  file     path of the .jsonl file
 *   string  project  name of the project directory
 *
 *   returns  { id, project, cwd, title, prompt, msgs, size, mtime }
 */
function readSession(file, project) {
  const st = fs.statSync(file);
  const r = {
    id: file.replace(/^.*\//, '').replace(/\.jsonl$/, ''),
    project,
    cwd: '',
    title: '',
    prompt: '',
    msgs: 0,
    size: st.size,
    mtime: st.mtimeMs,
  };

  for(const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if(!line) continue;
    const isUser = line.includes('"type":"user"');
    const isTitle = line.includes('"type":"custom-title"');
    if(!isUser && !isTitle && r.cwd) continue;

    let j;
    try {
      j = JSON.parse(line);
    } catch(e) {
      continue;
    }

    if(!r.cwd && j.cwd) r.cwd = j.cwd;
    if(j.type == 'custom-title' && j.customTitle) r.title = j.customTitle;
    if(j.type == 'user' && !j.isSidechain && !j.isMeta) {
      const t = promptText(j.message);
      if(t) {
        r.msgs++;
        if(!r.prompt) r.prompt = t;
      }
    }
  }
  r.prompt = r.prompt.replace(/\s+/g, ' ').trim();
  return r;
}

/* every session under dir, one record each; verbose logs each file. */
function listSessions(dir, verbose) {
  const out = [];
  for(const p of fs.readdirSync(dir)) {
    const pd = `${dir}/${p}`;
    let names;
    try {
      names = fs.readdirSync(pd);
    } catch(e) {
      continue;
    }
    for(const n of names) {
      if(!n.endsWith('.jsonl')) continue;
      if(verbose) process.stderr.write(`scanning ${pd}/${n}\n`);
      out.push(readSession(`${pd}/${n}`, p));
    }
  }
  return out;
}

/* true when record r passes every filter in o. */
function matches(r, o, now) {
  const age = (now - r.mtime) / DAY;
  if(o.project && !r.project.includes(o.project) && !r.cwd.includes(o.project)) return false;
  if(o.grep && !o.grep.test(`${r.title}\n${r.prompt}\n${r.id}`)) return false;
  if(o.older !== undefined && !(age > o.older)) return false;
  if(o.newer !== undefined && !(age < o.newer)) return false;
  if(o.minSize !== undefined && r.size < o.minSize) return false;
  if(o.maxSize !== undefined && r.size > o.maxSize) return false;
  if(o.maxMsgs !== undefined && r.msgs > o.maxMsgs) return false;
  return true;
}

const SORTS = {
  date: (a, b) => b.mtime - a.mtime,
  size: (a, b) => b.size - a.size,
  msgs: (a, b) => b.msgs - a.msgs,
  project: (a, b) => (a.project < b.project ? -1 : a.project > b.project ? 1 : b.mtime - a.mtime),
};

function human(n) {
  return n < 1024 ? `${n}B` : n < 1048576 ? `${(n / 1024).toFixed(0)}K` : `${(n / 1048576).toFixed(1)}M`;
}

function stamp(ms) {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
}

function clip(s, n) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  const dir = o.dir ?? `${process.env.HOME}/.claude/projects`;
  const sorter = SORTS[o.sort] ?? fail(`unknown sort key: ${o.sort}`);
  const now = Date.now();

  let rows = listSessions(dir, o.verbose).filter(r => matches(r, o, now)).sort(sorter);
  if(o.reverse) rows.reverse();
  if(o.limit !== undefined) rows = rows.slice(0, o.limit);

  if(o.ids) return process.stdout.write(rows.map(r => r.id + '\n').join(''));
  if(o.json) return process.stdout.write(JSON.stringify(rows, null, 2) + '\n');

  for(const r of rows) {
    const label = r.title ? `[${r.title}] ` : '';
    process.stdout.write(
      `${r.id}  ${stamp(r.mtime)}  ${human(r.size).padStart(5)}  ${String(r.msgs).padStart(3)}p  ` +
        `${clip(r.project.replace(/^-home-roman-?/, '~/').replace(/-/g, '/'), 28).padEnd(28)}  ` +
        `${clip(label + r.prompt, 60)}\n`,
    );
  }
  process.stderr.write(`${rows.length} session(s)\n`);
}

main();
