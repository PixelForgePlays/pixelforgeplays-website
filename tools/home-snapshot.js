#!/usr/bin/env node
/*
 * tools/home-snapshot.js (Brief 2213r3, W4: the homepage no-JS snapshot)
 * RETIRED Dec 29 2026: it only ran by hand, so the homepage copy went stale. The block is now plain words with no numbers.
 *
 * Writes the marked block inside index.html's #home-board <noscript> with the Board's top 3,
 * taken from the published lab.json and counts.json. Browsers with JavaScript never show it:
 * it sits in <noscript>, and board-mini.js mount() replaces the whole #home-board content on
 * load exactly as before. Crawlers and no-JS readers get names and numbers instead of
 * "The board needs JavaScript".
 *
 * Same ranking as the live strip: it loads the published pfp-tools/board-mini.js and calls its
 * own rows() and formatClv(), so the order, ranks and numbers are the browser's.
 *
 * What it can print: rank, name, @handle, sport, graded count and clvMean of the top 3 ranked
 * entrants (per-entrant totals), the counts.json ranked / on-the-Board numbers, and the
 * lab.json generatedUtc. Nothing from a pick row (fullLog, log, latest, today, recentEntries)
 * is read, so a sealed or pre-start pick cannot reach the snapshot.
 *
 * Usage (from the repo root, Node 18+):
 *   node tools/home-snapshot.js                      # live www files, rewrites index.html
 *   node tools/home-snapshot.js --lab f.json --counts c.json --board-mini b.js --index index.html
 *   node tools/home-snapshot.js --stdout             # print the block, write nothing
 * Fails loudly (exit 1, nothing written) on any unreadable or invalid input, or if the markers
 * are not found exactly once. The snapshot is only as fresh as the last run: re-run and commit.
 */
'use strict';
var fs = require('fs');
var path = require('path');

var SITE = 'https://www.pixelforgeplays.com';
var BEGIN = '<!-- PFP-SNAPSHOT-2213 BEGIN home-board';
var END = '<!-- PFP-SNAPSHOT-2213 END home-board -->';
var BOARD_URL = '/pixel-forge/builders.html';

function die(msg) { process.stderr.write('home-snapshot: FAIL: ' + msg + '\n'); process.exit(1); }

function args(argv) {
  var o = { lab: SITE + '/pixel-forge/data/lab.json', counts: SITE + '/pixel-forge/data/counts.json',
    boardMini: SITE + '/pfp-tools/board-mini.js', index: path.join(__dirname, '..', 'index.html'), stdout: false };
  for (var i = 2; i < argv.length; i++) {
    var a = argv[i];
    if (a === '--stdout') o.stdout = true;
    else if (a === '--lab') o.lab = argv[++i];
    else if (a === '--counts') o.counts = argv[++i];
    else if (a === '--board-mini') o.boardMini = argv[++i];
    else if (a === '--index') o.index = argv[++i];
    else die('unknown argument ' + a);
  }
  return o;
}

function read(src) {
  if (/^https?:\/\//.test(src)) {
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch in this Node; pass local files'));
    return fetch(src, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(src + ' HTTP ' + r.status);
      return r.text();
    });
  }
  return Promise.resolve(fs.readFileSync(src, 'utf8'));
}

// board-mini.js is a UMD file: run it with a CommonJS module object and take its exports.
function boardMini(text) {
  var m = { exports: {} };
  new Function('module', 'exports', text)(m, m.exports);
  var B = m.exports;
  ['rows', 'formatClv', 'feedOf'].forEach(function (k) { if (typeof B[k] !== 'function') throw new Error('board-mini.js has no ' + k + '()'); });
  return B;
}

// ASCII only: escape markup, then every non-ASCII character as a numeric reference.
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/[^\x20-\x7E]/g, function (c) { return '&#' + c.codePointAt(0) + ';'; });
}

var ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):\d{2}(\.\d+)?Z$/;

function block(B, data, counts) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.horses) || !Array.isArray(data.builders)) throw new Error('lab.json has no horses[] / builders[]');
  var g = ISO.exec(String(data.generatedUtc || ''));
  if (!g) throw new Error('lab.json generatedUtc is not an ISO UTC time: ' + data.generatedUtc);
  var feed = B.feedOf(counts);
  if (!feed) throw new Error('counts.json is not pfp-counts/1 with rankedOnBoard and entrants.total');
  var list = B.rows(data).slice(0, 3);
  if (!list.length) throw new Error('no ranked entrants in lab.json; refusing to write an empty snapshot');
  var when = g[1] + '-' + g[2] + '-' + g[3] + ' ' + g[4] + ':' + g[5] + ' UTC';
  var DOT = ' &middot; ';
  var items = list.map(function (r) {
    if (typeof r.clvMean !== 'number' || !isFinite(r.clvMean)) throw new Error('ranked row without a clvMean: ' + r.name);
    var sub = [r.handle ? '@' + r.handle : '', r.sport, r.picks + ' graded'].filter(Boolean).map(esc).join(DOT);
    return '<li><b>' + r.rank + '. ' + esc(r.name) + '</b>' + DOT + sub + DOT + '<b>' + esc(B.formatClv(r.clvMean)) + '</b> pts vs close</li>';
  });
  return [
    BEGIN + ' (written by tools/home-snapshot.js from lab.json generatedUtc ' + esc(data.generatedUtc) + '; do not edit by hand) -->',
    '<div class="status">',
    '<p>The Board, top 3. Snapshot of ' + when + ', not live. The live board needs JavaScript.</p>',
    '<ol style="margin:10px 0;padding-left:0;list-style:none">',
    items.join('\n'),
    '</ol>',
    '<p>' + feed.rankedOnBoard + ' ranked' + DOT + feed.entrants.total + ' on the Board' + DOT + 'points vs the DraftKings close. <a href="' + BOARD_URL + '">See the full board</a>.</p>',
    '</div>',
    END
  ].join('\n');
}

function splice(html, snap) {
  var b = html.split(BEGIN).length - 1, e = html.split(END).length - 1;
  if (b !== 1 || e !== 1) throw new Error('index.html markers: BEGIN ' + b + ', END ' + e + ' (need exactly 1 each)');
  var crlf = html.indexOf('\r\n') !== -1;
  var i = html.indexOf(BEGIN), j = html.indexOf(END) + END.length;
  if (j < i) throw new Error('index.html END marker comes before BEGIN');
  var body = crlf ? snap.replace(/\n/g, '\r\n') : snap;
  return html.slice(0, i) + body + html.slice(j);
}

function main() {
  var o = args(process.argv);
  Promise.all([read(o.lab), read(o.counts), read(o.boardMini)]).then(function (t) {
    var data, counts, B;
    try { data = JSON.parse(t[0]); } catch (e) { throw new Error('lab.json does not parse: ' + e.message); }
    try { counts = JSON.parse(t[1]); } catch (e) { throw new Error('counts.json does not parse: ' + e.message); }
    B = boardMini(t[2]);
    var snap = block(B, data, counts);
    if (/[^\x00-\x7F]/.test(snap)) throw new Error('snapshot is not ASCII');
    if (o.stdout) { process.stdout.write(snap + '\n'); return; }
    var html = fs.readFileSync(o.index, 'utf8');
    var out = splice(html, snap);
    fs.writeFileSync(o.index, out, 'utf8');
    process.stdout.write('home-snapshot: wrote ' + o.index + ' (' + Buffer.byteLength(out) + ' bytes), lab.json generatedUtc ' + data.generatedUtc + '\n');
  }).catch(function (e) { die(e && e.message ? e.message : String(e)); });
}

main();
