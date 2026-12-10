// Explicit Vercel route for POST /api/campaigns.
// Reuse the shared API handler so validation, authentication and Supabase logic
// remain identical to the catch-all route.
export { default } from './[...path].js';
