const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { randomUUID: uuid } = require('crypto');
const { UPLOADS_DIR } = require('../config');

// Only real raster images are accepted, and the stored extension is derived
// from the validated MIME type — never from the client's file name. This stops
// uploads of .html/.svg/.js files that would otherwise be served from our origin.
const ALLOWED = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

function imageUpload({ prefix = '', maxMb = 5 } = {}) {
  const storage = multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (req, file, cb) => {
      const p = typeof prefix === 'function' ? prefix(req) : prefix;
      cb(null, `${p}${uuid()}${ALLOWED[file.mimetype]}`);
    },
  });
  return multer({
    storage,
    limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
      if (ALLOWED[file.mimetype]) return cb(null, true);
      const err = new Error('invalid_file_type');
      err.code = 'INVALID_FILE_TYPE';
      cb(err);
    },
  });
}

/** Deletes a file previously saved under /uploads (ignores anything else). */
function removeUpload(publicPath) {
  if (!publicPath || typeof publicPath !== 'string' || !publicPath.startsWith('/uploads/')) return;
  const name = path.basename(publicPath);
  fs.promises.unlink(path.join(UPLOADS_DIR, name)).catch(() => {});
  require('../services/backup').removeRemote(name);
}

module.exports = { imageUpload, removeUpload };
