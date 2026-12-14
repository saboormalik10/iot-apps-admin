import { StationEditPage } from '@/features/admin/station-edit-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StationEditPage id={id} />;
}
