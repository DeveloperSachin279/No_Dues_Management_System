import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import db from './db/connection.js';
import { seedDatabase } from './db/seed.js';

import authRoutes from './routes/auth.routes.js';
import hodRoutes from './routes/hod.routes.js';
import professorRoutes from './routes/professor.routes.js';
import studentRoutes from './routes/student.routes.js';
import excelRoutes from './routes/excel.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import notificationsRoutes from './routes/notifications.routes.js';
import auditRoutes from './routes/audit.routes.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Health Check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'No Dues Academic ERP API', timestamp: new Date() });
});

// Mount Routes
app.use('/api/auth', authRoutes);
app.use('/api/hod', hodRoutes);
app.use('/api/professor', professorRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/excel', excelRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/audit', auditRoutes);

// Global Error Handler
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  console.error('[API Error]:', err);
  const status = err.status || 500;
  const message = err.message || 'An unexpected internal server error occurred.';
  res.status(status).json({ error: message });
});

async function startServer() {
  try {
    process.stdout.write('--- Starting No Dues Academic ERP Server ---\n');
    await db.init();
    await seedDatabase();

    const server = app.listen(Number(PORT), '0.0.0.0', () => {
      process.stdout.write(`ERP Server running on http://127.0.0.1:${PORT}\n`);
    });

    server.on('error', (err: any) => {
      console.error('Server error:', err);
    });
  } catch (error) {
    console.error('Fatal error during server startup:', error);
    process.exit(1);
  }
}

startServer();

export default app;
