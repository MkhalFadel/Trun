const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const cliPath = path.resolve(__dirname, '../src/index.js');

function createDirectory() {
   return fs.mkdtempSync(path.join(os.tmpdir(), 'trun-test-'));
}

function writeHistory(directory, history) {
   const historyDirectory = path.join(directory, '.trun');

   fs.mkdirSync(historyDirectory, { recursive: true });
   fs.writeFileSync(
      path.join(historyDirectory, 'history.json'),
      typeof history === 'string' ? history : JSON.stringify(history, null, 3)
   );
}

function runStatus(directory) {
   return spawnSync(process.execPath, [cliPath, 'status'], {
      cwd: directory,
      encoding: 'utf8'
   });
}

function execution(id, startedAt, duration, success, tasks) {
   return {
      id,
      startedAt,
      duration,
      success,
      tasks
   };
}

test('displays the latest successful execution', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, false, []),
      execution('run-2', '2026-01-02T11:30:00.000Z', 1500, true, [
         { name: 'build', status: 'success' }
      ])
   ]);

   try {
      const result = runStatus(directory);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Latest execution/);
      assert.match(result.stdout, /Execution: run-2/);
      assert.doesNotMatch(result.stdout, /Execution: run-1/);
      assert.match(result.stdout, /Date: 2026-01-02 11:30:00 UTC/);
      assert.match(result.stdout, /Duration: 1.5s/);
      assert.match(result.stdout, /Status: Success/);
      assert.match(result.stdout, /build: success/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('displays a failed execution and task statuses', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-failed', '2026-01-01T10:00:00.000Z', 250, false, [
         { name: 'build', status: 'success' },
         { name: 'deploy', status: 'failed' },
         { name: 'notify', status: 'skipped' }
      ])
   ]);

   try {
      const result = runStatus(directory);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution: run-failed/);
      assert.match(result.stdout, /Duration: 250ms/);
      assert.match(result.stdout, /Status: Failed/);
      assert.match(result.stdout, /build: success/);
      assert.match(result.stdout, /deploy: failed/);
      assert.match(result.stdout, /notify: skipped/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('handles missing and empty history gracefully', () => {
   const missingDirectory = createDirectory();
   const emptyDirectory = createDirectory();

   writeHistory(emptyDirectory, []);

   try {
      const missingResult = runStatus(missingDirectory);
      const emptyResult = runStatus(emptyDirectory);

      assert.equal(missingResult.status, 0);
      assert.match(missingResult.stdout, /No execution history found/);
      assert.equal(emptyResult.status, 0);
      assert.match(emptyResult.stdout, /No execution history found/);
   } finally {
      fs.rmSync(missingDirectory, { recursive: true, force: true });
      fs.rmSync(emptyDirectory, { recursive: true, force: true });
   }
});

test('reports invalid history data', () => {
   const directory = createDirectory();

   writeHistory(directory, '{ not valid JSON');

   try {
      const result = runStatus(directory);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /Error: Invalid execution history: expected valid JSON data/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});
