using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace IsletHook
{
    static class Program
    {
        const int ConnectTimeoutMs = 400;
        const int DecisionTimeoutMs = 115000;
        const int ReplyTimeoutMs = 3650000;
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);

        static int Main(string[] args)
        {
            try
            {
                Run(args.Length > 0 ? args[0] : "claude");
            }
            catch (Exception)
            {
            }
            return 0;
        }

        static void Run(string source)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
            var input = new StreamReader(Console.OpenStandardInput(), Utf8).ReadToEnd();
            var payload = serializer.Deserialize<Dictionary<string, object>>(input);
            var token = ReadToken();
            if (payload == null || token == null) return;

            object eventName;
            object toolName;
            payload.TryGetValue("hook_event_name", out eventName);
            payload.TryGetValue("tool_name", out toolName);
            var waitsForDecision = "PermissionRequest".Equals(eventName);
            var waitsForReply = "Stop".Equals(eventName);
            var waitsForAnswers = "PreToolUse".Equals(eventName) && "AskUserQuestion".Equals(toolName);
            payload.Remove("tool_response");

            var nonce = Nonce();
            var body = serializer.Serialize(payload);

            using (var pipe = new NamedPipeClientStream(".", "islet-hooks-" + Environment.UserName + ChannelSuffix(), PipeDirection.InOut))
            {
                pipe.Connect(ConnectTimeoutMs);
                var writer = new StreamWriter(pipe, Utf8) { AutoFlush = true };
                writer.WriteLine(serializer.Serialize(new Dictionary<string, object>
                {
                    { "nonce", nonce },
                    { "source", source },
                    { "body", body },
                    { "mac", Sign(token, "request\n" + nonce + "\n" + source + "\n" + body) },
                }));
                if (!waitsForDecision && !waitsForReply && !waitsForAnswers) return;

                var reading = new StreamReader(pipe, Utf8).ReadLineAsync();
                if (!reading.Wait(waitsForDecision ? DecisionTimeoutMs : ReplyTimeoutMs) || reading.Result == null) return;
                var reply = Verified(serializer, token, nonce, reading.Result);
                if (reply == null) return;
                if (waitsForAnswers) WriteAnswers(serializer, payload, reply);
                else if (waitsForReply) WriteContinue(serializer, reply);
                else WriteDecision(serializer, reply);
            }
        }

        static Dictionary<string, object> Verified(JavaScriptSerializer serializer, string token, string nonce, string line)
        {
            var envelope = serializer.Deserialize<Dictionary<string, object>>(line);
            object body;
            object mac;
            if (envelope == null || !envelope.TryGetValue("body", out body) || !envelope.TryGetValue("mac", out mac)) return null;
            if (!(body is string) || !(mac is string)) return null;
            if (!Same(Sign(token, "reply\n" + nonce + "\n" + (string)body), (string)mac)) return null;
            return serializer.Deserialize<Dictionary<string, object>>((string)body);
        }

        static void WriteDecision(JavaScriptSerializer serializer, Dictionary<string, object> reply)
        {
            object behavior;
            if (!reply.TryGetValue("behavior", out behavior)) return;
            if (!"allow".Equals(behavior) && !"deny".Equals(behavior)) return;

            var decision = new Dictionary<string, object> { { "behavior", behavior } };
            object message;
            object remember;
            if ("deny".Equals(behavior)) decision["message"] = reply.TryGetValue("message", out message) && message is string ? message : "Denied from Islet.";
            if ("allow".Equals(behavior) && reply.TryGetValue("updatedPermissions", out remember) && remember is System.Collections.ArrayList) decision["updatedPermissions"] = remember;

            Write(serializer, new Dictionary<string, object>
            {
                { "hookSpecificOutput", new Dictionary<string, object> { { "hookEventName", "PermissionRequest" }, { "decision", decision } } },
            });
        }

        static void WriteAnswers(JavaScriptSerializer serializer, Dictionary<string, object> payload, Dictionary<string, object> reply)
        {
            object answers;
            object input;
            if (!reply.TryGetValue("answers", out answers) || !(answers is Dictionary<string, object>)) return;
            if (!payload.TryGetValue("tool_input", out input) || !(input is Dictionary<string, object>)) return;
            var chosen = new Dictionary<string, object>();
            foreach (var pair in (Dictionary<string, object>)answers)
            {
                if (pair.Value is string && ((string)pair.Value).Trim().Length > 0) chosen[pair.Key] = pair.Value;
            }
            if (chosen.Count == 0) return;
            var updated = new Dictionary<string, object>((Dictionary<string, object>)input);
            updated["answers"] = chosen;
            Write(serializer, new Dictionary<string, object>
            {
                { "hookSpecificOutput", new Dictionary<string, object> { { "hookEventName", "PreToolUse" }, { "permissionDecision", "allow" }, { "updatedInput", updated } } },
            });
        }

        static void WriteContinue(JavaScriptSerializer serializer, Dictionary<string, object> reply)
        {
            object decision;
            object reason;
            if (!reply.TryGetValue("decision", out decision) || !"block".Equals(decision)) return;
            if (!reply.TryGetValue("reason", out reason) || !(reason is string) || ((string)reason).Trim().Length == 0) return;
            var output = new Dictionary<string, object> { { "decision", "block" }, { "reason", reason } };
            object notice;
            if (reply.TryGetValue("systemMessage", out notice) && notice is string) output["systemMessage"] = notice;
            Write(serializer, output);
        }

        static void Write(JavaScriptSerializer serializer, Dictionary<string, object> output)
        {
            var stdout = new StreamWriter(Console.OpenStandardOutput(), Utf8);
            stdout.Write(serializer.Serialize(output));
            stdout.Flush();
        }

        static string Nonce()
        {
            var bytes = new byte[16];
            using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
            return Hex(bytes);
        }

        static string Sign(string token, string text)
        {
            using (var hmac = new HMACSHA256(Utf8.GetBytes(token))) return Hex(hmac.ComputeHash(Utf8.GetBytes(text)));
        }

        static string Hex(byte[] bytes)
        {
            var text = new StringBuilder(bytes.Length * 2);
            foreach (var value in bytes) text.Append(value.ToString("x2"));
            return text.ToString();
        }

        static bool Same(string a, string b)
        {
            if (a.Length != b.Length) return false;
            var difference = 0;
            for (var i = 0; i < a.Length; i++) difference |= a[i] ^ b[i];
            return difference == 0;
        }

        static string ChannelSuffix()
        {
            var channel = Environment.GetEnvironmentVariable("ISLET_HOOK_CHANNEL");
            if (string.IsNullOrEmpty(channel) || channel.Length > 32) return "";
            foreach (var letter in channel)
            {
                if (!((letter >= 'a' && letter <= 'z') || (letter >= '0' && letter <= '9') || letter == '-')) return "";
            }
            return "-" + channel;
        }

        static string ReadToken()
        {
            var file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Islet", "hook-token" + ChannelSuffix());
            return File.Exists(file) ? File.ReadAllText(file).Trim() : null;
        }
    }
}
