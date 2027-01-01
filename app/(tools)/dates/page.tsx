'use client';

import { AuthGate } from '@/components/AuthGate';
import { RoleGate } from '@/components/RoleGate';
import DatesBoard from './components/DatesBoard';

/**
 * Dates — the personal tracker for renewals, birthdays and deadlines.
 *
 * Personal, not team data: rows in `important_dates` are scoped by RLS to
 * the signed-in user alone, and the gate mirrors the retired personal
 * tools (toolkit/admin, no feature flag) rather than the cricket gates.
 */
export default function DatesPage() {
  return (
    <AuthGate variant="toolkit">
      <RoleGate allowed={['toolkit', 'admin']}>
        <DatesBoard />
      </RoleGate>
    </AuthGate>
  );
}
