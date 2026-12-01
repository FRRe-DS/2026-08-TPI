import { Router } from 'express';
import { healthCheck, publicConfig } from '../controllers/healthController';

const router = Router();

router.get('/health', healthCheck);
router.get('/config', publicConfig);

export default router;
