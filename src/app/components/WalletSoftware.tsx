import v6 from "@/v6";

/** Links to the desktop and mobile wallets. */
export default function WalletSoftware({ wide = false }: { wide?: boolean }) {
  return (
    <section className={`${v6.panel} ${wide ? v6.wide : ""}`}>
      <h3>Wallet software</h3>
      <p>
        Explore the official repositories for the desktop and mobile wallets, including installation
        guides and releases.
      </p>
      <div className={v6.actions}>
        <a className={v6.btn} href="https://github.com/Keryx-Labs/keryx-desktop-wallet" target="_blank" rel="noopener noreferrer">
          Desktop wallet
        </a>
        <a className={v6.btn} href="https://github.com/Keryx-Labs/keryx-mobile-wallet" target="_blank" rel="noopener noreferrer">
          Mobile wallet
        </a>
      </div>
    </section>
  );
}
