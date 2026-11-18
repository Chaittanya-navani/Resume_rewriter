import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "./ui/button";
import LoadingComponent from "./LoadingComponent";
import Image from "next/image";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const response = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const responseBody = await response.text();
      let result;
      try {
        result = JSON.parse(responseBody);
      } catch (parseError) {
        const contentType = response.headers.get("content-type");
        const requestId = response.headers.get("x-vercel-id");
        const responseDetails = responseBody
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 240);

        console.error("Login API returned a non-JSON response", {
          status: response.status,
          contentType,
          requestId,
          body: responseBody.slice(0, 1000),
        });

        throw new Error(
          `Login API returned HTTP ${response.status} instead of JSON${
            requestId ? ` (request ${requestId})` : ""
          }${responseDetails ? `: ${responseDetails}` : ""}`
        );
      }

      if (!response.ok) {
        throw new Error(result.error || `Login failed with HTTP ${response.status}`);
      }

      if (typeof result.token !== "string" || !result.token) {
        console.error("Login API response did not include a valid token", {
          status: response.status,
        });
        throw new Error("Login API returned a successful response without a token");
      }

      localStorage.setItem("token", result.token);
      setError(null);
      router.push("/resume-rewrite");
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white p-8 rounded-2xl shadow-2xl w-full max-w-lg">
      <div className="flex justify-center items-center">
        <Image src="/logopng.png" width={80} height={10} alt="logo" />
      </div>
      <p className="text-center text-indigo-700 text-2xl font-bold my-3">
        Login To Your Account
      </p>
      <form onSubmit={handleLogin} className="space-y-6">
        <div>
          <label
            htmlFor="email"
            className="block text-sm font-semibold text-gray-700"
          >
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="mt-1 block w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent sm:text-base"
          />
        </div>
        <div>
          <label
            htmlFor="password"
            className="block text-sm font-semibold text-gray-700"
          >
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="mt-1 block w-full px-4 py-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent sm:text-base"
          />
        </div>
        {error && (
          <div className="text-red-500 text-center text-sm">{error}</div>
        )}
        <Button
          type="submit"
          disabled={loading}
          className={`w-full py-5 mt-4 text-lg font-bold rounded-full transition duration-300 ${
            loading
              ? "bg-gray-300 cursor-not-allowed"
              : "bg-indigo-600 hover:bg-indigo-700 text-white"
          } shadow-lg transform hover:scale-105`}
        >
          {loading ? <LoadingComponent /> : "Sign In"}
        </Button>
      </form>
    </div>
  );
}
