export function StubPage({ title }: { title: string }) {
  return (
    <section aria-labelledby="page-title" className="space-y-2">
      <h1 id="page-title" className="text-2xl font-semibold">
        {title}
      </h1>
      <p className="text-muted-foreground">Coming soon.</p>
    </section>
  )
}
