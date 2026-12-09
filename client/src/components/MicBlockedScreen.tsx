import { Header, TestHeaderActions } from './Header';
import { MicBlocked } from './MicBlocked';
import { PartStepper } from './PartStepper';

/** Full-page replacement for a test screen when the mic is blocked/unsupported. */
export function MicBlockedScreen({
  part,
  reason,
}: {
  part: 1 | 2 | 3;
  reason: 'denied' | 'unsupported';
}) {
  return (
    <div className="page">
      <Header center={<PartStepper current={part} />}>
        <TestHeaderActions />
      </Header>
      <main style={{ flex: 1, padding: '40px 16px', display: 'flex', alignItems: 'flex-start' }}>
        <MicBlocked reason={reason} variant="page" />
      </main>
    </div>
  );
}
