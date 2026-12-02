import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { SHOP } from "@/lib/shop-config";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

const IS_DEMO_MODE =
  process.env.NEXT_PUBLIC_DEMO_MODE === "true" &&
  process.env.NODE_ENV !== "production";

export default function Home() {
  return (
    <main
      id="main-content"
      className="min-h-screen flex flex-col items-center gap-6 px-8 pt-[10vh] pb-8"
    >
      <Image
        src="/logo.jpeg"
        alt="The Chop Shop"
        width={160}
        height={160}
        className="rounded-full"
        priority
        sizes="160px"
      />
      <h1 className="text-4xl font-bold text-gold text-center">
        The Chop Shop
        <span className="block text-lg font-normal text-muted-foreground mt-1">
          Barbershop in Watsonville, CA
        </span>
      </h1>

      <div className="flex flex-col gap-4 mt-4 w-full max-w-sm">
        <Link
          href="/join"
          className="flex items-center justify-center rounded-lg border border-gold bg-card p-5 text-center hover:bg-gold/10 transition-colors"
        >
          <span className="text-lg font-semibold text-gold">Join the Queue</span>
        </Link>
        <a
          href={SHOP.bookingUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center rounded-lg btn-gold p-5 text-center transition-colors"
        >
          <span className="text-lg font-bold">Book Appointment</span>
        </a>
        <a
          href={SHOP.mainSiteUrl}
          className="flex items-center justify-center rounded-lg border border-border bg-card min-h-12 px-5 text-sm font-medium text-foreground hover:border-gold transition-colors"
        >
          &larr; Visit Main Website (Services, Barbers &amp; Gallery)
        </a>
      </div>

      {IS_DEMO_MODE && (
        <section
          aria-label="Local demo shortcuts"
          className="w-full max-w-sm rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-center space-y-2"
        >
          <p className="text-xs font-semibold text-emerald-300 uppercase tracking-wider">
            Local Demo Mode (PIN &amp; SMS code: 123456)
          </p>
          <div className="grid grid-cols-3 gap-2 text-sm">
            <Link
              href="/kiosk"
              className="flex items-center justify-center min-h-11 rounded-md border border-border bg-card hover:border-gold"
            >
              Kiosk
            </Link>
            <Link
              href="/staff"
              className="flex items-center justify-center min-h-11 rounded-md border border-border bg-card hover:border-gold"
            >
              Staff
            </Link>
            <Link
              href="/display"
              className="flex items-center justify-center min-h-11 rounded-md border border-border bg-card hover:border-gold"
            >
              TV Board
            </Link>
          </div>
        </section>
      )}

      <footer className="mt-8 pt-6 footer-border text-center text-sm text-muted-foreground space-y-1">
        <p>
          <a
            href={SHOP.mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center min-h-11 px-2 hover:text-gold transition-colors"
          >
            {SHOP.address}
          </a>
        </p>
        <p>
          <a
            href={SHOP.phoneTel}
            className="inline-flex items-center min-h-11 px-2 hover:text-gold transition-colors"
          >
            {SHOP.phone}
          </a>
        </p>
        <p className="py-1">{SHOP.hours.short}</p>
        <p className="flex items-center justify-center gap-3 pt-1">
          <Link
            href="/privacy"
            className="inline-flex items-center min-h-11 px-3 hover:text-gold transition-colors"
          >
            Privacy
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            href="/terms"
            className="inline-flex items-center min-h-11 px-3 hover:text-gold transition-colors"
          >
            Terms
          </Link>
        </p>
      </footer>
    </main>
  );
}
