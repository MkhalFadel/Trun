const path = require('path');
const { findConfigFile, loadConfigFile } = require('../config/configLoader');
const { validateConfig } = require('../config/configValidator');
const { resolveDependencies } = require('../core/dependencyResolver');

function graphCommand() {
   try {
      const configPath = findConfigFile();

      if (!configPath) {
         throw new Error('No configuration file found. Run "trun init" to create one.');
      }

      const rawConfig = loadConfigFile(configPath);
      const config = validateConfig(rawConfig, path.dirname(configPath));
      const taskOrder = resolveDependencies(config.tasks);

      if (taskOrder.length === 0) {
         console.log('No tasks found.');
         return;
      }

      console.log('Workflow dependency graph:\n');

      for (const taskName of taskOrder) {
         const dependencies = config.tasks[taskName].dependsOn;
         const line = dependencies.length === 0
            ? `${taskName} (independent)`
            : `${taskName} <- ${dependencies.join(', ')}`;

         console.log(line);
      }
   } catch (error) {
      console.error(`Error: ${error.message}`);
      process.exitCode = 1;
   }
}

module.exports = graphCommand;
