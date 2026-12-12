// Entry point (npm start). When backups are configured, the database and images are restored from
// storage *before* the database is opened, then the server starts. See services/backup.js.
require('./config');
const backup = require('./services/backup');

backup.restore()
  .then(() => require('./server').start())
  .catch(e => {
    console.error('[boot] ⛔ داتا لە storage وەرنەگیرا، سێرڤەر دەست پێناکات بۆ ئەوەی هیچ داتایەک لەدەست نەچێت:', e.message);
    process.exit(1);
  });
