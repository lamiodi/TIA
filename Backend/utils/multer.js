import fs from 'fs';
import multer from 'multer';

const tmpDir = 'tmp';
if (!fs.existsSync(tmpDir)) {
  fs.mkdirSync(tmpDir, { recursive: true });
}

const upload = multer({
  dest: `${tmpDir}/`,
  limits: {
    fileSize: 150 * 1024 * 1024, // 150 MB
  },
});

export default upload;
