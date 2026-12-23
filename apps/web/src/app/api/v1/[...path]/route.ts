export const dynamic = 'force-dynamic';
function unavailable() {
  return Response.json(
    {
      detail:
        'The processing backend is not configured for this deployment. Set STUDIO_API_ORIGIN to your private-platform API origin; this frontend does not simulate uploads, analysis or jobs.',
      configured: false,
    },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
export {
  unavailable as GET,
  unavailable as POST,
  unavailable as PUT,
  unavailable as PATCH,
  unavailable as DELETE,
};
