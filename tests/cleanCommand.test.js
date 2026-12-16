const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const cleanCommand = require('../src/commands/clean');

const cliPath = path.resolve(__dirname, '../src/index.js');

function createDirectory() {
   return fs.mkdtempSync(path.join(os.tmpdir(), 'trun-test-'));
}

function writeHistory(directory) {
   const historyDirectory = path.join(directory, '.trun');

   fs.mkdirSync(historyDirectory, { recursive: true });
   fs.writeFileSync(path.join(historyDirectory, 'history.json'), '[]');
}

function runClean(directory, args = []) {
   return spawnSync(process.execPath, [cliPath, 'clean', ...args], {
      cwd: directory,
      encoding: 'utf8'
   });
}

async function inDirectory(directory, callback) {
   const previousDirectory = process.cwd();

   process.chdir(directory);

   try {
      return await callback();
   } finally {
      process.chdir(previousDirectory);
   }
}

async function captureConsole(callback) {
   const messages = [];
   const originalLog = console.log;

   console.log = message => messages.push(message);

   try {
      await callback();
   } finally {
      console.log = originalLog;
   }

   return messages.join('\n');
}

test('clears history after confirmation', async () => {
   const directory = createDirectory();
   const historyPath = path.join(directory, '.trun', 'history.json');

   writeHistory(directory);

   try {
      let prompted = false;
      const output = await inDirectory(directory, () => captureConsole(async () => {
         await cleanCommand({}, async () => {
            prompted = true;
            return { confirm: true };
         });
      }));

      assert.equal(prompted, true);
      assert.equal(fs.existsSync(historyPath), false);
      assert.match(output, /Execution history cleared/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('clears history with --force', () => {
   const directory = createDirectory();
   const historyPath = path.join(directory, '.trun', 'history.json');

   writeHistory(directory);

   try {
      const result = runClean(directory, ['--force']);

      assert.equal(result.status, 0);
      assert.equal(fs.existsSync(historyPath), false);
      assert.match(result.stdout, /Execution history cleared/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('leaves history unchanged when confirmation is declined', async () => {
   const directory = createDirectory();
   const historyPath = path.join(directory, '.trun', 'history.json');

   writeHistory(directory);

   try {
      const content = fs.readFileSync(historyPath, 'utf8');
      const output = await inDirectory(directory, () => captureConsole(async () => {
         await cleanCommand({}, async () => ({ confirm: false }));
      }));

      assert.equal(fs.readFileSync(historyPath, 'utf8'), content);
      assert.match(output, /Cleanup cancelled/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('handles missing history gracefully', () => {
   const directory = createDirectory();

   try {
      const result = runClean(directory, ['--force']);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /No execution history found/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('preserves the project and unrelated Trun files', () => {
   const directory = createDirectory();
   const historyDirectory = path.join(directory, '.trun');

   writeHistory(directory);
   fs.writeFileSync(path.join(directory, 'trun.yml'), 'version: 1\ntasks: {}\n');
   fs.writeFileSync(path.join(directory, 'notes.txt'), 'Keep this file.');
   fs.writeFileSync(path.join(historyDirectory, 'other.json'), '{}');

   try {
      const result = runClean(directory, ['--force']);

      assert.equal(result.status, 0);
      assert.equal(fs.existsSync(historyDirectory), true);
      assert.equal(fs.existsSync(path.join(historyDirectory, 'history.json')), false);
      assert.equal(fs.readFileSync(path.join(historyDirectory, 'other.json'), 'utf8'), '{}');
      assert.equal(fs.readFileSync(path.join(directory, 'trun.yml'), 'utf8'), 'version: 1\ntasks: {}\n');
      assert.equal(fs.readFileSync(path.join(directory, 'notes.txt'), 'utf8'), 'Keep this file.');
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('reports filesystem errors when history is not a file', () => {
   const directory = createDirectory();
   const historyPath = path.join(directory, '.trun', 'history.json');

   fs.mkdirSync(historyPath, { recursive: true });

   try {
      const result = runClean(directory, ['--force']);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /Error:/);
      assert.equal(fs.existsSync(historyPath), true);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});
