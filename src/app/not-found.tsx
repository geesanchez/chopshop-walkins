import Link from "next/link";
import Image from "next/image";

export default function NotFound() {
  return (
    <main
      id="main-content"
      className="min-h-screen flex flex-col items-center justify-center gap-6 p-6 text-center"
    >
      <Link href="/">
        <Image
          src="/logo.jpeg"
          alt="The Chop Shop home"
          width={100}
          height={100}
          className="rounded-full"
          sizes="100px"
        />
      </Link>
      <h1 className="text-4xl font-bold text-gold">Page Not Found</h1>
      <p className="text-lg text-muted-foreground">
        This page doesn&apos;t exist.
      </p>
      <Link
        href="/"
        className="mt-4 inline-flex items-center justify-center min-h-12 rounded-lg btn-gold px-6 py-3 transition-colors"
      >
        Back to Home
      </Link>
    </main>
  );
}
