import { z } from 'zod';

// Zod is faster when it can write code while running, and our security rules do not allow that. It has to be told
// before any schema exists, so this file is imported first.
z.config({ jitless: true });
