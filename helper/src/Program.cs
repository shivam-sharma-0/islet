using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

namespace IsletHelper
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            NativeMethods.EnableDpiAwareness();
            var watcher = new FieldWatcher();
            var keyboard = new KeyboardHook();
            var serializer = new JavaScriptSerializer();
            var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));

            keyboard.Triggered += () => Output.Send("hotkey");
            watcher.Start();
            keyboard.Start();
            Output.Send("ready");

            string line;
            while ((line = input.ReadLine()) != null)
            {
                try
                {
                    Handle(watcher, keyboard, serializer.Deserialize<Dictionary<string, object>>(line));
                }
                catch (Exception)
                {
                }
            }
        }

        static T Get<T>(Dictionary<string, object> command, string key) where T : class
        {
            object value;
            return command.TryGetValue(key, out value) ? value as T : null;
        }

        static bool Flag(Dictionary<string, object> command, string key)
        {
            object value;
            return command.TryGetValue(key, out value) && true.Equals(value);
        }

        static void Handle(FieldWatcher watcher, KeyboardHook keyboard, Dictionary<string, object> command)
        {
            if (command == null) return;
            switch (Get<string>(command, "cmd"))
            {
                case "apps":
                    var apps = Get<IEnumerable>(command, "apps");
                    if (apps != null) watcher.SetApps(apps.OfType<string>());
                    break;
                case "arm":
                    keyboard.Arm(Flag(command, "on"));
                    break;
                case "replace":
                    Replace(command);
                    break;
            }
        }

        static void Replace(Dictionary<string, object> command)
        {
            var text = Get<string>(command, "text");
            var expected = Get<string>(command, "key");
            var send = Flag(command, "send");
            object eraseValue;
            var erase = command.TryGetValue("erase", out eraseValue) && eraseValue is int ? Math.Min(Math.Max((int)eraseValue, 0), 2000) : 0;
            FocusedField focus = null;
            var reader = new System.Threading.Thread(() => { try { focus = FieldWatcher.CurrentFocus(); } catch (Exception) { } });
            reader.SetApartmentState(System.Threading.ApartmentState.MTA);
            reader.Start();
            reader.Join();

            string refused = null;
            if (string.IsNullOrEmpty(text)) refused = "empty";
            else if (focus == null || expected == null || focus.Key != expected) refused = "field-changed";
            else if (focus.IsPassword) refused = "password";

            var ok = refused == null && Replacer.ReplaceFocusedText(text, send, erase);
            Output.Send(new Dictionary<string, object> { { "type", "replaced" }, { "ok", ok }, { "sent", ok && send }, { "reason", refused }, { "expected", expected }, { "actual", focus == null ? null : focus.Key } });
        }
    }
}
