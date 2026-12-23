import { CONFIG } from 'src/config-global';

import { OperationsReferReceiveView } from 'src/sections/operations/view';

import { PermissionGuard } from 'src/auth/guard';

// ----------------------------------------------------------------------

export const metadata = { title: `Refer Receive | Dashboard - ${CONFIG.appName}` };

export default function Page() {
  return (
    <PermissionGuard perm="web.operations.refer_receive.view">
      <OperationsReferReceiveView />
    </PermissionGuard>
  );
}
