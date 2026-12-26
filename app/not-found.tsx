import Link from 'next/link';

export default function NotFound() {
  return (
    <main style={{ display: 'grid', gap: '1rem', justifyItems: 'center', padding: '20vh 1rem', textAlign: 'center' }}>
      <h1>There is no page here</h1>
      <Link href="/">Start page</Link>
    </main>
  );
}
