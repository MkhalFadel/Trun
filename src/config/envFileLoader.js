const fs = require('fs');
const path = require('path');

function envFileError(filePath, lineNumber, message) {
   return new Error(`${filePath}:${lineNumber}: ${message}`);
}

function parseEnvFile(content, filePath = '<env-file>') {
   const environment = new Map();
   const lines = content.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);

   for (const [index, line] of lines.entries()) {
      const trimmedLine = line.trim();

      if (trimmedLine === '' || trimmedLine.startsWith('#')) {
         continue;
      }

      const separatorIndex = line.indexOf('=');

      if (separatorIndex === -1) {
         throw envFileError(filePath, index + 1, 'Expected KEY=VALUE.');
      }

      const key = line.slice(0, separatorIndex).trim();

      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
         throw envFileError(filePath, index + 1, 'Invalid environment variable name.');
      }

      let value = line.slice(separatorIndex + 1).trim();
      const quote = value[0];

      if (quote === '"' || quote === "'") {
         const quotedValue = value.slice(1, -1);

         if (
            value.length < 2 ||
            value[value.length - 1] !== quote ||
            quotedValue.includes(quote)
         ) {
            throw envFileError(filePath, index + 1, 'Unmatched quote in value.');
         }

         value = quotedValue;
      } else if (value.includes('"') || value.includes("'")) {
         throw envFileError(filePath, index + 1, 'Unmatched quote in value.');
      }

      if (value.includes('\0')) {
         throw envFileError(filePath, index + 1, 'Values cannot contain a null byte.');
      }

      environment.set(key, value);
   }

   return Object.fromEntries(environment);
}

function loadEnvFile(filePath) {
   const resolvedPath = path.resolve(process.cwd(), filePath);
   let content;

   try {
      content = fs.readFileSync(resolvedPath, 'utf8');
   } catch (error) {
      throw new Error(`Failed to read env file "${resolvedPath}": ${error.message}`);
   }

   return parseEnvFile(content, resolvedPath);
}

module.exports = {
   loadEnvFile,
   parseEnvFile
};
