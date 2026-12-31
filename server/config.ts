const port = Number(process.env.PORT || 4000);
const publicUrl = (process.env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, '');

export const config = {
  port,
  host: process.env.HOST || '127.0.0.1',
  publicUrl,
  secure: publicUrl.startsWith('https:'),
  dataDir: process.env.DATA_DIR || 'data',
  signups: process.env.SIGNUPS !== 'off',
  // Unset means "the newest Opus this key can use" (see chat.ts).
  model: process.env.PATCHBAY_MODEL || '',
};
