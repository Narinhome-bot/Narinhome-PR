import express from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { requireAuth } from './src/middleware/auth.ts';
import masterRoutes from './src/routes/masterRoutes.ts';
import procurementRoutes from './src/routes/procurementRoutes.ts';
import issueAndReportRoutes from './src/routes/issueAndReportRoutes.ts';
import { verifySignedFileToken } from './src/services/receiptStorage.ts';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Signed temporary URL endpoint for private receipt files (Section 8)
app.get('/api/receipts/file', (req, res) => {
  const token = String(req.query.token ?? '');
  const verified = verifySignedFileToken(token);
  if (!verified) {
    return res.status(403).json({ error: 'ลิงก์เข้าถึงไฟล์หมดอายุหรือไม่ถูกต้อง' });
  }
  res.sendFile(verified.filePath);
});

// Authenticated API routes
app.use('/api', requireAuth, masterRoutes);
app.use('/api', requireAuth, procurementRoutes);
app.use('/api', requireAuth, issueAndReportRoutes);

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
