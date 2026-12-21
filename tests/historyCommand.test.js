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

function runHistory(directory, args = []) {
   return spawnSync(process.execPath, [cliPath, 'history', ...args], {
      cwd: directory,
      encoding: 'utf8'
   });
}

function assertInvalidHistory(history, expectedError) {
   const directory = createDirectory();

   writeHistory(directory, history);

   try {
      const historyPath = path.join(directory, '.trun', 'history.json');
      const content = fs.readFileSync(historyPath, 'utf8');
      const result = runHistory(directory);

      assert.equal(result.status, 1);
      assert.match(result.stderr, expectedError);
      assert.equal(fs.readFileSync(historyPath, 'utf8'), content);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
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

test('displays execution details and task summaries', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 1500, true, [
         { name: 'build', status: 'success' },
         { name: 'test', status: 'success' }
      ]),
      execution('run-2', '2026-01-02T11:30:00.000Z', 250, false, [
         { name: 'deploy', status: 'failed' },
         { name: 'notify', status: 'skipped' }
      ])
   ]);

   try {
      const result = runHistory(directory);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution history \(showing 2 of 2\)/);
      assert.ok(result.stdout.indexOf('Execution: run-2') < result.stdout.indexOf('Execution: run-1'));
      assert.match(result.stdout, /Date: 2026-01-02 11:30:00 UTC/);
      assert.match(result.stdout, /Duration: 250ms/);
      assert.match(result.stdout, /Status: Failed/);
      assert.match(result.stdout, /Tasks: deploy \(failed\), notify \(skipped\)/);
      assert.match(result.stdout, /Duration: 1.5s/);
      assert.match(result.stdout, /Status: Success/);
      assert.match(result.stdout, /Tasks: build \(success\), test \(success\)/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('limits history to the latest executions', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, []),
      execution('run-2', '2026-01-02T10:00:00.000Z', 100, true, []),
      execution('run-3', '2026-01-03T10:00:00.000Z', 100, true, [])
   ]);

   try {
      const result = runHistory(directory, ['--limit', '2']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution history \(showing 2 of 3\)/);
      assert.match(result.stdout, /Execution: run-3/);
      assert.match(result.stdout, /Execution: run-2/);
      assert.doesNotMatch(result.stdout, /Execution: run-1/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('filters failed executions in newest-first order without changing history', () => {
   const directory = createDirectory();
   const history = [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, []),
      execution('run-2', '2026-01-02T10:00:00.000Z', 100, false, []),
      execution('run-3', '2026-01-03T10:00:00.000Z', 100, true, []),
      execution('run-4', '2026-01-04T10:00:00.000Z', 100, false, [])
   ];

   writeHistory(directory, history);

   try {
      const historyPath = path.join(directory, '.trun', 'history.json');
      const originalHistory = fs.readFileSync(historyPath, 'utf8');
      const result = runHistory(directory, ['--failed']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution history \(showing 2 of 2\)/);
      assert.ok(result.stdout.indexOf('Execution: run-4') < result.stdout.indexOf('Execution: run-2'));
      assert.doesNotMatch(result.stdout, /Execution: run-1|Execution: run-3/);
      assert.equal(fs.readFileSync(historyPath, 'utf8'), originalHistory);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('applies --limit to failed executions', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, false, []),
      execution('run-2', '2026-01-02T10:00:00.000Z', 100, true, []),
      execution('run-3', '2026-01-03T10:00:00.000Z', 100, false, []),
      execution('run-4', '2026-01-04T10:00:00.000Z', 100, false, [])
   ]);

   try {
      const result = runHistory(directory, ['--failed', '--limit', '2']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution history \(showing 2 of 3\)/);
      assert.match(result.stdout, /Execution: run-4/);
      assert.match(result.stdout, /Execution: run-3/);
      assert.doesNotMatch(result.stdout, /Execution: run-1|Execution: run-2/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('filters successful executions in newest-first order without changing history', () => {
   const directory = createDirectory();
   const history = [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, []),
      execution('run-2', '2026-01-02T10:00:00.000Z', 100, false, []),
      execution('run-3', '2026-01-03T10:00:00.000Z', 100, true, []),
      execution('run-4', '2026-01-04T10:00:00.000Z', 100, false, [])
   ];

   writeHistory(directory, history);

   try {
      const historyPath = path.join(directory, '.trun', 'history.json');
      const originalHistory = fs.readFileSync(historyPath, 'utf8');
      const result = runHistory(directory, ['--success']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution history \(showing 2 of 2\)/);
      assert.ok(result.stdout.indexOf('Execution: run-3') < result.stdout.indexOf('Execution: run-1'));
      assert.doesNotMatch(result.stdout, /Execution: run-2|Execution: run-4/);
      assert.equal(fs.readFileSync(historyPath, 'utf8'), originalHistory);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('applies --limit to successful executions', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, []),
      execution('run-2', '2026-01-02T10:00:00.000Z', 100, false, []),
      execution('run-3', '2026-01-03T10:00:00.000Z', 100, true, []),
      execution('run-4', '2026-01-04T10:00:00.000Z', 100, true, [])
   ]);

   try {
      const result = runHistory(directory, ['--success', '--limit', '2']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution history \(showing 2 of 3\)/);
      assert.match(result.stdout, /Execution: run-4/);
      assert.match(result.stdout, /Execution: run-3/);
      assert.doesNotMatch(result.stdout, /Execution: run-1|Execution: run-2/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('reports when no failed executions match', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, [])
   ]);

   try {
      const result = runHistory(directory, ['--failed']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /No failed executions found/);
      assert.doesNotMatch(result.stdout, /Execution history/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('reports when no successful executions match', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, false, [])
   ]);

   try {
      const result = runHistory(directory, ['--success']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /No successful executions found/);
      assert.doesNotMatch(result.stdout, /Execution history/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('rejects combining --failed with an execution ID', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, false, [])
   ]);

   try {
      const result = runHistory(directory, ['run-1', '--failed']);

      assert.equal(result.status, 1);
      assert.match(
         result.stderr,
         /Error: Cannot combine --failed with an execution ID/
      );
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('rejects combining --success with an execution ID or --failed', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, [])
   ]);

   try {
      const withId = runHistory(directory, ['run-1', '--success']);
      assert.equal(withId.status, 1);
      assert.match(
         withId.stderr,
         /Error: Cannot combine --success with an execution ID/
      );

      const withFailed = runHistory(directory, ['--success', '--failed']);
      assert.equal(withFailed.status, 1);
      assert.match(
         withFailed.stderr,
         /Error: Cannot combine --success with --failed/
      );
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('displays a successful execution by ID', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-success', '2026-01-01T10:00:00.000Z', 1500, true, [
         {
            name: 'build',
            status: 'success',
            duration: 1500,
            attempts: 1
         }
      ])
   ]);

   try {
      const result = runHistory(directory, ['run-success']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution: run-success/);
      assert.match(result.stdout, /Date: 2026-01-01 10:00:00 UTC/);
      assert.match(result.stdout, /Duration: 1.5s/);
      assert.match(result.stdout, /Status: Success/);
      assert.match(result.stdout, /build\n      Status: success\n      Duration: 1.5s\n      Attempts: 1/);
      assert.doesNotMatch(result.stdout, /Execution history/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('displays failed tasks and error messages by execution ID', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-failed', '2026-01-01T10:00:00.000Z', 500, false, [
         {
            name: 'deploy',
            status: 'failed',
            duration: 500,
            attempts: 2,
            error: 'Deploy command exited with code 1.'
         },
         {
            name: 'notify',
            status: 'skipped',
            duration: 0,
            attempts: 0
         }
      ])
   ]);

   try {
      const result = runHistory(directory, ['run-failed']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Status: Failed/);
      assert.match(result.stdout, /deploy\n      Status: failed\n      Duration: 500ms\n      Attempts: 2\n      Error: Deploy command exited with code 1/);
      assert.match(result.stdout, /notify\n      Status: skipped\n      Duration: 0ms\n      Attempts: 0/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('reports an error when an execution ID does not exist', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, [])
   ]);

   try {
      const result = runHistory(directory, ['missing-run']);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /Error: Execution "missing-run" not found/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('displays missing optional task fields as not recorded', () => {
   const directory = createDirectory();

   writeHistory(directory, [
      execution('run-optional', '2026-01-01T10:00:00.000Z', 100, true, [
         { name: 'build', status: 'success' }
      ])
   ]);

   try {
      const result = runHistory(directory, ['run-optional']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /build\n      Status: success\n      Duration: Not recorded\n      Attempts: Not recorded/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('handles missing and empty history gracefully', () => {
   const missingDirectory = createDirectory();
   const emptyDirectory = createDirectory();

   writeHistory(emptyDirectory, []);

   try {
      const missingResult = runHistory(missingDirectory);
      const emptyResult = runHistory(emptyDirectory);

      assert.equal(missingResult.status, 0);
      assert.match(missingResult.stdout, /No execution history found/);
      assert.equal(emptyResult.status, 0);
      assert.match(emptyResult.stdout, /No execution history found/);
   } finally {
      fs.rmSync(missingDirectory, { recursive: true, force: true });
      fs.rmSync(emptyDirectory, { recursive: true, force: true });
   }
});

test('reports invalid history without changing the history file', () => {
   const directory = createDirectory();
   const invalidHistory = '{ not valid JSON';

   writeHistory(directory, invalidHistory);

   try {
      const result = runHistory(directory);
      const historyPath = path.join(directory, '.trun', 'history.json');

      assert.equal(result.status, 1);
      assert.match(result.stderr, /Error: Invalid execution history: expected valid JSON data/);
      assert.equal(fs.readFileSync(historyPath, 'utf8'), invalidHistory);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('rejects history that is not an array', () => {
   assertInvalidHistory(
      { executions: [] },
      /Error: Invalid execution history: expected an array of executions/
   );
});

test('rejects an execution without an ID', () => {
   assertInvalidHistory([
      {
         startedAt: '2026-01-01T10:00:00.000Z',
         duration: 100,
         success: true,
         tasks: []
      }
   ], /Error: Invalid execution history: execution at index 0 must have an ID/);
});

test('rejects a task with an invalid status', () => {
   assertInvalidHistory([
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, [
         { name: 'build', status: 'pending' }
      ])
   ], /Error: Invalid execution history: execution at index 0 has a task with an invalid status/);
});

test('rejects a task with an invalid duration', () => {
   assertInvalidHistory([
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, [
         { name: 'build', status: 'success', duration: -1 }
      ])
   ], /Error: Invalid execution history: execution at index 0 has a task with an invalid duration/);
});

test('rejects a task with invalid attempts', () => {
   assertInvalidHistory([
      execution('run-1', '2026-01-01T10:00:00.000Z', 100, true, [
         { name: 'build', status: 'success', attempts: 1.5 }
      ])
   ], /Error: Invalid execution history: execution at index 0 has a task with invalid attempts/);
});
