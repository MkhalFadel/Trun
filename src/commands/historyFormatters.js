function formatDateTime(startedAt) {
   return new Date(startedAt)
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d{3}Z$/, ' UTC');
}

function formatDuration(duration) {
   if (duration < 1000) {
      return `${duration}ms`;
   }

   const totalSeconds = duration / 1000;

   if (totalSeconds < 60) {
      return `${Number(totalSeconds.toFixed(3))}s`;
   }

   const hours = Math.floor(totalSeconds / 3600);
   const minutes = Math.floor((totalSeconds % 3600) / 60);
   const seconds = Number((totalSeconds % 60).toFixed(3));
   const parts = [];

   if (hours > 0) {
      parts.push(`${hours}h`);
   }

   if (minutes > 0 || hours > 0) {
      parts.push(`${minutes}m`);
   }

   if (seconds > 0 || parts.length === 0) {
      parts.push(`${seconds}s`);
   }

   return parts.join(' ');
}

module.exports = {
   formatDateTime,
   formatDuration
};
