const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

function saveExecution(execution, directory = process.cwd()) {
   const historyDirectory = path.join(directory, '.trun');
   const historyPath = path.join(historyDirectory, 'history.json');

   fs.mkdirSync(historyDirectory, { recursive: true });

   let history = [];

   if (fs.existsSync(historyPath)) {
      const content = fs.readFileSync(historyPath, 'utf8');
      history = JSON.parse(content);
   }

   const savedExecution = {
      id: randomUUID(),
      ...execution
   };

   history.push(savedExecution);

   fs.writeFileSync(
      historyPath,
      `${JSON.stringify(history, null, 3)}\n`
   );

   return savedExecution;
}

module.exports = {
   saveExecution
};