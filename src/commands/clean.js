const fs = require('fs');
const path = require('path');
const inquirer = require('inquirer');

async function cleanCommand(options = {}, prompt = inquirer.prompt) {
   try {
      const historyPath = path.join(process.cwd(), '.trun', 'history.json');

      if (!fs.existsSync(historyPath)) {
         console.log('No execution history found.');
         return;
      }

      if (!options.force) {
         const { confirm } = await prompt([
            {
               type: 'confirm',
               name: 'confirm',
               message: 'Are you sure you want to clear execution history?',
               default: false
            }
         ]);

         if (!confirm) {
            console.log('Cleanup cancelled.');
            return;
         }
      }

      fs.unlinkSync(historyPath);

      console.log('Execution history cleared.');
   } catch (error) {
      console.error(`Error: ${error.message}`);
      process.exitCode = 1;
   }
}

module.exports = cleanCommand;
