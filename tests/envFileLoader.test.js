const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
   loadEnvFile,
   parseEnvFile
} = require('../src/config/envFileLoader');

function createDirectory(t) {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-env-file-'));

   t.after(() => {
      fs.rmSync(directory, { recursive: true, force: true });
   });

   return directory;
}

test('parses comments, blank lines, quoted and empty values, and equals signs', () => {
   const parsed = parseEnvFile(
      '\uFEFF# comment\r\n\r\nPLAIN=value\r\n' +
      'SINGLE=\'a value\'\n' +
      'DOUBLE="quoted=value # text"\n' +
      'EMPTY=\n' +
      'INLINE=value # literal\n' +
      'DOLLAR=$(not-executed) $HOME\n',
      '/project/.env'
   );

   assert.deepEqual(parsed, {
      PLAIN: 'value',
      SINGLE: 'a value',
      DOUBLE: 'quoted=value # text',
      EMPTY: '',
      INLINE: 'value # literal',
      DOLLAR: '$(not-executed) $HOME'
   });
});

test('uses the last definition when a key is duplicated', () => {
   const parsed = parseEnvFile('VALUE=first\nVALUE="second=value"\n');

   assert.deepEqual(parsed, { VALUE: 'second=value' });
});

test('preserves environment variable names that overlap object properties', () => {
   const parsed = parseEnvFile('__proto__=safe\n');

   assert.equal(Object.hasOwn(parsed, '__proto__'), true);
   assert.equal(parsed.__proto__, 'safe');
});

test('reports malformed entries and unmatched quotes with file and line', () => {
   const cases = [
      ['# comment\nMALFORMED', 2, /Expected KEY=VALUE/],
      ['VALID=value\nBAD-NAME=value', 2, /Invalid environment variable name/],
      ['VALID=value\nQUOTED="unfinished', 2, /Unmatched quote/],
      ['QUOTED="closed"extra"', 1, /Unmatched quote/],
      ['UNQUOTED=unexpected"quote', 1, /Unmatched quote/]
   ];

   for (const [content, lineNumber, errorPattern] of cases) {
      assert.throws(
         () => parseEnvFile(content, '/project/settings.env'),
         error => {
            assert.match(error.message, new RegExp(
               `^/project/settings\\.env:${lineNumber}:`
            ));
            assert.match(error.message, errorPattern);
            return true;
         }
      );
   }
});

test('rejects values containing null bytes with file and line', () => {
   assert.throws(
      () => parseEnvFile('VALUE=before\0after', '/project/settings.env'),
      /\/project\/settings\.env:1: Values cannot contain a null byte/
   );
});

test('loads a file and reports read errors with its resolved path', t => {
   const directory = createDirectory(t);
   const filePath = path.join(directory, 'settings.env');
   fs.writeFileSync(filePath, 'KEY=value\n');

   assert.deepEqual(loadEnvFile(filePath), { KEY: 'value' });

   const missingFilePath = path.join(directory, 'missing.env');
   assert.throws(
      () => loadEnvFile(missingFilePath),
      error => error.message.includes(missingFilePath) &&
         error.message.includes('Failed to read env file')
   );
});
