export async function POST() {
  return Response.json({ error: "As ações são executadas pelo servidor durante o chat." }, { status: 410 });
}
