export const envConfig = {
  database: {
    url: process.env.DATABASE_URL || 'postgresql://postgres:aaa123aaa@localhost:5432/wsp_automation',
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'your-super-secret-jwt-key-change-this-in-production',
    expiration: process.env.JWT_EXPIRATION || '1d',
  },
  app: {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: parseInt(process.env.PORT || '3002'),
  },
  cors: {
    origin: process.env.CORS_ORIGIN || 'http://localhost:3001',
  },
};
