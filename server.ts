import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { securityHeadersMiddleware } from './server/middleware/security.ts';
import healthRoutes from './server/routes/healthRoutes.ts';
import directoryRoutes from './server/routes/directoryRoutes.ts';
import medicineRoutes from './server/routes/medicineRoutes.ts';
import labRoutes from './server/routes/labRoutes.ts';
import interactionRoutes from './server/routes/interactionRoutes.ts';
import prescriptionRoutes from './server/routes/prescriptionRoutes.ts';
import analyticsRoutes from './server/routes/analyticsRoutes.ts';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Core Middleware
app.use(securityHeadersMiddleware);
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Modular API Routes (preserving all existing API contracts)
app.use(healthRoutes);
app.use(directoryRoutes);
app.use(medicineRoutes);
app.use(labRoutes);
app.use(interactionRoutes);
app.use(prescriptionRoutes);
app.use(analyticsRoutes);

// Vite Dev Server / Production Static Hosting
async function startServer() {
  const distDir = path.join(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const hasDist = fs.existsSync(distIndex);

  if (process.env.NODE_ENV === 'production' && hasDist) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.sendFile(distIndex);
    });
  } else {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      console.error('Vite dev middleware error:', viteErr);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Medical Assistant Server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.VERCEL !== '1' && process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  startServer();
}

export default app;
