import { CONFIG } from 'src/config-global';

import { WardOutstandingView } from 'src/sections/ward-outstanding/view';

import { PermissionGuard } from 'src/auth/guard';

// ----------------------------------------------------------------------

export const metadata = { title: `Ward Outstanding Linen | Dashboard - ${CONFIG.appName}` };

export default function Page() {
  return (
    <PermissionGuard perm="web.operations.ward_outstanding.view">
      <WardOutstandingView />
    </PermissionGuard>
  );
}
