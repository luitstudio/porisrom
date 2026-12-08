import type { Metadata } from "next";
import Image from "next/image";

import logo from "../../../../frontend/public/images/brand/porisrom-logo.png";

import { LoginForm } from "./login-form";
import "./login.css";

export const metadata: Metadata = {
  title: "Log in — Porisrom Admin",
};

export default function LoginPage() {
  return (
    <main className="admin-login">
      <div className="admin-login-layout">
        <section className="admin-login-panel">
          <div className="admin-login-content">
            <div className="admin-login-heading">
              <h1>Login to your account</h1>
              <p>Please enter your details to login.</p>
            </div>
            <LoginForm />
          </div>
          <footer className="admin-login-footer">© {new Date().getFullYear()} Porisrom</footer>
        </section>
        <aside className="admin-login-brand" aria-label="Porisrom workspace">
          <div className="admin-login-brand-top">
            <Image src={logo} alt="Porisrom logo" className="admin-login-logo" priority />
            <h2>Porisrom</h2>
            <p>Connect. Collaborate. Grow.</p>
          </div>
          <div className="admin-login-brand-bottom">
            <h3>Porisrom Workspace</h3>
            <p>Manage freelancers, clients, projects and platform operations from one place.</p>
          </div>
        </aside>
      </div>
    </main>
  );
}
