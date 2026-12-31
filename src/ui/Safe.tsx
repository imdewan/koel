import { Component, type ReactNode } from "react";
import { toast } from "../lib/ui.ts";
import { Button } from "./bits.tsx";

type Props = { children: ReactNode; /** Part of a page: put it away and carry on. Without this, it is the whole page. */ close?: () => void };

/** One broken part must not take the rest of the mail down with it. */
export class Safe extends Component<Props, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override componentDidCatch(): void {
    if (!this.props.close) return;
    this.props.close();
    toast("That part of Magpie stopped working. Your mail is safe.", { tone: "error" });
    this.setState({ broken: false });
  }
  override render(): ReactNode {
    if (!this.state.broken) return this.props.children;
    if (this.props.close) return null;
    return (
      <main className="broken">
        <div className="stack">
          <h1>Magpie stopped working</h1>
          <p className="lead">Your mail is safe, and so is anything you were writing. Loading the page again usually fixes it.</p>
          <div className="sheet-foot start"><Button kind="solid" size="l" onClick={() => location.reload()}>Load again</Button></div>
        </div>
      </main>
    );
  }
}
