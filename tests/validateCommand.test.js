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

function writeConfig(directory, tasks, workflowEnv = '', workflowSettings = '') {
   const envConfig = workflowEnv ? `env:\n${workflowEnv}\n\n` : '';
   const settingsConfig = workflowSettings
      ? `settings:\n${workflowSettings}\n\n`
      : '';

   fs.writeFileSync(
      path.join(directory, 'trun.yml'),
      `version: 1\n\n${envConfig}${settingsConfig}tasks:\n${tasks}\n`
   );
}

function runValidate(directory) {
   return spawnSync(process.execPath, [cliPath, 'validate'], {
      cwd: directory,
      encoding: 'utf8'
   });
}

test('accepts a valid workflow-level retry default', () => {
   const directory = createDirectory();

   writeConfig(directory, `
   task:
      command: echo
`, '', '   retries: 2');

   try {
      const result = runValidate(directory);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Configuration is valid/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('rejects invalid workflow-level retry defaults', () => {
   for (const retries of ['-1', '1.5', 'many']) {
      const directory = createDirectory();

      writeConfig(directory, `
   task:
      command: echo
`, '', `   retries: ${retries}`);

      try {
         const result = runValidate(directory);

         assert.equal(result.status, 1, `expected ${retries} to be rejected`);
         assert.match(result.stderr, /settings\.retries/);
      } finally {
         fs.rmSync(directory, { recursive: true, force: true });
      }
   }
});

test('rejects unsupported task conditions', () => {
   const directory = createDirectory();

   writeConfig(directory, `
   build:
      command: echo
      condition: unknown
`);

   try {
      const result = runValidate(directory);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /tasks\.build\.condition/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('accepts task tags', () => {
   const directory = createDirectory();

   writeConfig(directory, `
   task:
      command: echo
      tags: [release, ci]
`);

   try {
      const result = runValidate(directory);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Configuration is valid/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('rejects invalid task tags', () => {
   for (const tags of ['release', '[release, 42]', '[""]']) {
      const directory = createDirectory();

      writeConfig(directory, `
   task:
      command: echo
      tags: ${tags}
`);

      try {
         const result = runValidate(directory);

         assert.equal(result.status, 1, `expected tags ${tags} to be rejected`);
         assert.match(result.stderr, /tasks\.task\.tags/);
      } finally {
         fs.rmSync(directory, { recursive: true, force: true });
      }
   }
});

test('accepts valid workflow-level environment variables', () => {
   const directory = createDirectory();

   writeConfig(directory, `
   task:
      command: echo
`, '   GREETING: hello');

   try {
      const result = runValidate(directory);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Configuration is valid/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('rejects non-string workflow-level environment values', () => {
   const directory = createDirectory();

   writeConfig(directory, `
   task:
      command: echo
`, '   COUNT: 42');

   try {
      const result = runValidate(directory);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /env\.COUNT/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('accepts relative and absolute task working directories', () => {
   const directory = createDirectory();
   const relativeDirectory = path.join(directory, 'relative-directory');
   const absoluteDirectory = path.join(directory, 'absolute-directory');

   fs.mkdirSync(relativeDirectory);
   fs.mkdirSync(absoluteDirectory);
   writeConfig(directory, `
   relative:
      command: echo
      cwd: ./relative-directory
   absolute:
      command: echo
      cwd: ${JSON.stringify(absoluteDirectory)}
`);

   try {
      const result = runValidate(directory);

      assert.equal(result.status, 0);
      assert.match(result.stdout, /Configuration is valid/);
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('rejects a task working directory that does not exist', () => {
   const directory = createDirectory();
   const configuredPath = './missing-directory';

   writeConfig(directory, `
   build:
      command: echo
      cwd: ${configuredPath}
`);

   try {
      const result = runValidate(directory);

      assert.equal(result.status, 1);
      assert.match(
         result.stderr,
         /Task "build" cwd "\.\/missing-directory" does not exist/
      );
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});

test('rejects a task working directory that points to a file', () => {
   const directory = createDirectory();
   const configuredPath = './not-a-directory';

   fs.writeFileSync(path.join(directory, 'not-a-directory'), 'file');
   writeConfig(directory, `
   build:
      command: echo
      cwd: ${configuredPath}
`);

   try {
      const result = runValidate(directory);

      assert.equal(result.status, 1);
      assert.match(
         result.stderr,
         /Task "build" cwd "\.\/not-a-directory" is not a directory/
      );
   } finally {
      fs.rmSync(directory, { recursive: true, force: true });
   }
});
