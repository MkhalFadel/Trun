const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { saveExecution } = require('../src/storage/historyStore');

test('creates the history directory and saves an execution', () => {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-test-'));

   const execution = {
      startedAt: new Date().toISOString(),
      duration: 1500,
      success: true,
      tasks: [
         {
            name: 'build',
            status: 'success',
            duration: 1500,
            attempts: 1
         }
      ]
   };

   const saved = saveExecution(execution, directory);
   const historyPath = path.join(directory, '.trun', 'history.json');
   const history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));

   assert.ok(saved.id);
   assert.equal(history.length, 1);
   assert.equal(history[0].id, saved.id);
   assert.equal(history[0].success, true);
   assert.equal(history[0].tasks[0].name, 'build');

   fs.rmSync(directory, { recursive: true, force: true });
});

test('appends new executions without overwriting previous history', () => {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-test-'));

   const first = saveExecution({
      startedAt: new Date().toISOString(),
      duration: 1000,
      success: true,
      tasks: []
   }, directory);

   const second = saveExecution({
      startedAt: new Date().toISOString(),
      duration: 2000,
      success: false,
      tasks: []
   }, directory);

   const historyPath = path.join(directory, '.trun', 'history.json');
   const history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));

   assert.equal(history.length, 2);
   assert.equal(history[0].id, first.id);
   assert.equal(history[1].id, second.id);

   fs.rmSync(directory, { recursive: true, force: true });
});