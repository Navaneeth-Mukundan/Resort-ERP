import { EmployeeProfilePage } from '@/components/employees/employee-profile-page';

export default async function Page({ params }: { params: Promise<{ employeeId: string }> }) {
  const { employeeId } = await params;
  return <EmployeeProfilePage employeeId={employeeId} />;
}
