import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "./page";
import { ApiError } from "@/lib/api";

const signIn = vi.fn();
const replace = vi.fn();

vi.mock("../providers", () => ({
  useAuth: () => ({ signIn }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

describe("sign-in form", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    signIn.mockReset();
    replace.mockReset();
  });

  it("shows a clear validation message for invalid email input", async () => {
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "not-an-email" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid email address and password.");
    expect(signIn).not.toHaveBeenCalled();
  });

  it("signs in and routes to the dashboard", async () => {
    signIn.mockResolvedValue(undefined);
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "member@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "valid-password" } });
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(signIn).toHaveBeenCalledWith("member@example.test", "valid-password"));
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });

  it("displays backend errors without leaking raw response data", async () => {
    signIn.mockRejectedValue(new ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect"));
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "member@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong-password" } });
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect");
  });
});
