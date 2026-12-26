import { api } from '@/lib/api/config';
import { restRoute } from '@/lib/api/kit';

export const dynamic = 'force-dynamic';
const handle = restRoute(api);
export { handle as GET, handle as POST, handle as PATCH };
