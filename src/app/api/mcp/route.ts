import { api } from '@/lib/api/config';
import { mcpRoute } from '@/lib/api/kit';

export const dynamic = 'force-dynamic';
const handle = mcpRoute(api);
export { handle as GET, handle as POST, handle as DELETE };
