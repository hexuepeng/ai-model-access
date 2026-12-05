import { createServer, type Socket } from "node:net";
import { expect, test } from "vitest";
import { createSmtpMailer } from "../src/mailer";

/** Just enough SMTP for one message, standing in for the operator's mail server. */
function startFakeSmtp() {
  const received: string[] = [];
  const server = createServer((socket: Socket) => {
    let inData = false;
    let buffer = "";
    socket.write("220 fake ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      if (inData) {
        if (!buffer.endsWith("\r\n.\r\n")) return;
        received.push(buffer);
        buffer = "";
        inData = false;
        return void socket.write("250 queued\r\n");
      }
      for (const line of buffer.split("\r\n").filter(Boolean)) {
        const command = line.slice(0, 4).toUpperCase();
        if (command === "EHLO") socket.write("250 fake\r\n");
        else if (command === "DATA") {
          inData = true;
          socket.write("354 go ahead\r\n");
        } else if (command === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
      buffer = "";
    });
  });
  return new Promise<{ url: string; received: string[]; close(): void }>(
    (resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as { port: number };
        resolve({
          url: `smtp://127.0.0.1:${port}`,
          received,
          close: () => server.close(),
        });
      });
    },
  );
}

test("with SMTP configured, a message is delivered to the operator's mail server", async () => {
  const smtp = await startFakeSmtp();
  const mailer = createSmtpMailer({
    url: smtp.url,
    from: "no-reply@practice.example",
  });

  await mailer.send({
    to: "newcomer@practice.example",
    subject: "验证码",
    text: "code 123456",
  });
  smtp.close();

  expect(smtp.received).toHaveLength(1);
  expect(smtp.received[0]).toContain("To: newcomer@practice.example");
  expect(smtp.received[0]).toContain("From: no-reply@practice.example");
  expect(smtp.received[0]).toContain("code 123456");
});
