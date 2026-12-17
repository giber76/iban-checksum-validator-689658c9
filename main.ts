// Fastest Bulk IBAN Checksum Validator in Node.
//
// One pass over the input bytes. For each line: spaces are skipped and
// a-z is upper-cased on the fly (c | 32 maps both cases of an ASCII
// letter to its lower case, and nothing else into a-z, so bytes like
// '[', '{', '`' and every non-ASCII byte fall outside the range).
//
// The mod-97 checksum is split in two. The body (characters from the
// fifth on) is accumulated as acc while scanning; the head (the two
// country letters and the two check digits, six decimal digits once
// letters become 10-35) is kept aside. The rotated number is
// body * 10^6 + head, and 10^6 mod 97 is 27, so the line is valid
// exactly when (acc * 27 + head) % 97 === 1.
//
// acc is reduced mod 97 whenever it passes 10^7. That bound keeps
// every intermediate product (acc * 100 for a digit pair or a letter,
// acc * 27 at the end) inside V8's 31-bit small-integer range, which
// is measurably faster than letting acc grow into a double. Adjacent
// digit pairs and letter pairs are folded in one step for the same
// reason: fewer loop turns, fewer reductions.
//
// A line that is already known to be invalid (bad leading letters, a
// letter among the check digits, punctuation or a non-ASCII letter
// inside, or a 35th character) is abandoned at once and the rest of
// it is skipped with Buffer.indexOf, a native memchr, instead of
// being walked byte by byte in JavaScript.
//
// Answers are written as bytes into a preallocated buffer that grows
// only if a test of very short lines needs more room than half the
// input size.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inDir)[0];
const buf = readFileSync(inDir + '/' + name);
const n = buf.length;

let out = Buffer.allocUnsafe((n >> 1) + 65536);
let op = 0;

function emit(cc0: number, cc1: number, valid: boolean): void {
  if (op + 11 > out.length) {
    const bigger = Buffer.allocUnsafe(out.length * 2 + 65536);
    out.copy(bigger, 0, 0, op);
    out = bigger;
  }
  out[op] = cc0;
  out[op + 1] = cc1;
  out[op + 2] = 32; // space
  if (valid) {
    out[op + 3] = 86; // V
    out[op + 4] = 65; // A
    out[op + 5] = 76; // L
    out[op + 6] = 73; // I
    out[op + 7] = 68; // D
    out[op + 8] = 10; // LF
    op += 9;
  } else {
    out[op + 3] = 73; // I
    out[op + 4] = 78; // N
    out[op + 5] = 86; // V
    out[op + 6] = 65; // A
    out[op + 7] = 76; // L
    out[op + 8] = 73; // I
    out[op + 9] = 68; // D
    out[op + 10] = 10; // LF
    op += 11;
  }
}

let i = 0;
while (i < n) {
  let cc0: number;
  let cc1: number;
  let head: number;

  // Fast head: most lines begin with the four head characters in a
  // row (compact, or the first group of four). Anything else --
  // leading spaces, spaces inside the head, a bad leading character
  // -- falls through to the slow path below.
  const a = buf[i] | 32;
  const b = buf[i + 1] | 32;
  const d1 = buf[i + 2];
  const d2 = buf[i + 3];
  if (
    a >= 97 && a <= 122 &&
    b >= 97 && b <= 122 &&
    d1 >= 48 && d1 <= 57 &&
    d2 >= 48 && d2 <= 57
  ) {
    cc0 = a - 32;
    cc1 = b - 32;
    head = (a - 87) * 10000 + (b - 87) * 100 + (d1 - 48) * 10 + (d2 - 48);
    i += 4;
  } else {
    // Slow head: skip spaces before each of the four characters.
    let c: number;
    while (i < n && buf[i] === 32) i++;
    if (i >= n) { emit(88, 88, false); break; } // spaces only, no LF
    c = buf[i];
    if (c === 10) { i++; emit(88, 88, false); continue; } // empty line
    let u = c | 32;
    if (u < 97 || u > 122) {
      const e = buf.indexOf(10, i);
      i = e < 0 ? n : e + 1;
      emit(88, 88, false);
      continue;
    }
    cc0 = u - 32;
    i++;
    while (i < n && buf[i] === 32) i++;
    if (i >= n) { emit(88, 88, false); break; }
    c = buf[i];
    u = c | 32;
    if (u < 97 || u > 122) {
      const e = buf.indexOf(10, i);
      i = e < 0 ? n : e + 1;
      emit(88, 88, false);
      continue;
    }
    cc1 = u - 32;
    i++;
    head = (cc0 - 55) * 10000 + (cc1 - 55) * 100;
    let ok = true;
    for (let k = 0; k < 2; k++) {
      while (i < n && buf[i] === 32) i++;
      if (i >= n) { ok = false; break; }
      c = buf[i];
      if (c < 48 || c > 57) { ok = false; break; }
      head += (c - 48) * (k === 0 ? 10 : 1);
      i++;
    }
    if (!ok) {
      const e = buf.indexOf(10, i);
      i = e < 0 ? n : e + 1;
      emit(cc0, cc1, false);
      continue;
    }
  }

  // Body: characters from the fifth on, until the line feed.
  let len = 4;
  let acc = 0;
  let bad = false;
  while (i < n) {
    const c = buf[i++];
    if (c >= 48 && c <= 57) {
      // Fold a second digit in the same step when one follows.
      const c2 = buf[i];
      if (c2 >= 48 && c2 <= 57) {
        acc = acc * 100 + (c - 48) * 10 + (c2 - 48);
        i++;
        len++;
      } else {
        acc = acc * 10 + (c - 48);
      }
      if (acc > 10000000) acc %= 97;
      len++;
    } else if (c === 32) {
      continue;
    } else if (c === 10) {
      break;
    } else {
      const u = c | 32;
      if (u >= 97 && u <= 122) {
        const u2 = buf[i] | 32;
        if (u2 >= 97 && u2 <= 122) {
          // Two letters are four decimal digits; reduce first so
          // acc * 10000 stays a small integer.
          if (acc > 100000) acc %= 97;
          acc = acc * 10000 + (u - 87) * 100 + (u2 - 87);
          i++;
          len++;
        } else {
          acc = acc * 100 + (u - 87);
        }
        if (acc > 10000000) acc %= 97;
        len++;
      } else {
        bad = true;
        const e = buf.indexOf(10, i);
        i = e < 0 ? n : e + 1;
        break;
      }
    }
    if (len > 34) {
      bad = true;
      const e = buf.indexOf(10, i);
      i = e < 0 ? n : e + 1;
      break;
    }
  }

  emit(cc0, cc1, !bad && len >= 15 && (acc * 27 + head) % 97 === 1);
}

// The input is <id>.in and the answer is <id>.out; keep the whole
// name if it ever arrives without that suffix instead of truncating it.
const outName = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name + '.out';
writeFileSync(outDir + '/' + outName, out.subarray(0, op));
