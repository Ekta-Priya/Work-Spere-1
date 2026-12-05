import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshAccessToken, setAccessToken } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe("refreshAccessToken", () => {
  it("shares one in-flight refresh request across concurrent callers", async () => {
    let resolveResponse!: (response: Response) => void;
    const responsePromise = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const fetchMock = vi.fn(() => responsePromise);
    vi.stubGlobal("fetch", fetchMock);

    const first = refreshAccessToken();
    const second = refreshAccessToken();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveResponse({
      ok: true,
      status: 200,
      json: async () => ({ data: { accessToken: "restored-access-token" } }),
    } as Response);

    await expect(Promise.all([first, second])).resolves.toEqual([
      "restored-access-token",
      "restored-access-token",
    ]);
  });

  it("treats a no-cookie 204 response as an unauthenticated session", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
      json: async () => {
        throw new Error("A 204 response has no JSON body");
      },
    }));

    await expect(refreshAccessToken()).resolves.toBeNull();
  });
});
