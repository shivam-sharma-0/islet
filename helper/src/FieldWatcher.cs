using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Windows.Automation;

namespace IsletHelper
{
    sealed class FocusedField
    {
        public string App;
        public string Key;
        public bool IsPassword;
    }

    sealed class FieldWatcher
    {
        const int IntervalMs = 120;
        const int MaxTextLength = 600;

        readonly Dictionary<uint, string> processNames = new Dictionary<uint, string>();
        volatile HashSet<string> apps = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        volatile string lastSignature;
        string lastKey;
        int seenTyped;
        int seenErased;
        int readTyped;
        int readErased;
        int typingTyped;
        int typingErased;
        string lastForeground;
        DateTime typingSentAt = DateTime.MinValue;

        public void SetApps(IEnumerable<string> names)
        {
            apps = new HashSet<string>(names.Where(name => !string.IsNullOrWhiteSpace(name)), StringComparer.OrdinalIgnoreCase);
            lastSignature = null;
        }

        public void Start()
        {
            var thread = new Thread(Loop) { IsBackground = true, Name = "FieldWatcher" };
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
        }

        public static FocusedField CurrentFocus()
        {
            var window = NativeMethods.GetForegroundWindow();
            if (window == IntPtr.Zero) return null;
            var app = ProcessNameOf(window);
            var element = AutomationElement.FocusedElement;
            if (app == null || element == null) return null;
            return new FocusedField { App = app, Key = KeyFor(app, element), IsPassword = element.Current.IsPassword };
        }

        static string KeyFor(string app, AutomationElement element)
        {
            return app + ":" + string.Join(".", element.GetRuntimeId());
        }

        static string ProcessNameOf(IntPtr window)
        {
            uint processId;
            NativeMethods.GetWindowThreadProcessId(window, out processId);
            try
            {
                return Process.GetProcessById((int)processId).ProcessName;
            }
            catch (ArgumentException)
            {
                return null;
            }
        }

        void Loop()
        {
            while (true)
            {
                Dictionary<string, object> message;
                try
                {
                    message = Read();
                }
                catch (Exception ex)
                {
                    message = None("error-" + ex.GetType().Name, null);
                }
                Publish(message);
                ReportTyping();
                ReportForeground();
                Thread.Sleep(IntervalMs);
            }
        }

        void ReportForeground()
        {
            var window = NativeMethods.GetForegroundWindow();
            var app = window == IntPtr.Zero ? "" : CachedProcessName(window) ?? "";
            if (app == lastForeground) return;
            lastForeground = app;
            Output.Send(new Dictionary<string, object> { { "type", "foreground" }, { "app", app } });
        }

        void ReportTyping()
        {
            var typed = KeyActivity.Typed;
            var erased = KeyActivity.Erased;
            if (typed == typingTyped && erased == typingErased) return;
            typingTyped = typed;
            typingErased = erased;
            if ((DateTime.UtcNow - typingSentAt).TotalMilliseconds < 1000) return;
            var window = NativeMethods.GetForegroundWindow();
            if (window == IntPtr.Zero) return;
            var app = CachedProcessName(window);
            if (app == null) return;
            typingSentAt = DateTime.UtcNow;
            Output.Send(new Dictionary<string, object> { { "type", "typing" }, { "app", app } });
        }

        static Dictionary<string, object> None(string reason, string app)
        {
            return new Dictionary<string, object> { { "type", "none" }, { "reason", reason }, { "app", app } };
        }

        void Publish(Dictionary<string, object> message)
        {
            if ((string)message["type"] == "none") lastKey = null;
            var signature = (string)message["type"] == "none"
                ? "none|" + message["reason"] + "|" + message["app"]
                : string.Join("|", message["key"], message["text"], Bounds(message));
            if (signature == lastSignature) return;
            lastSignature = signature;
            seenTyped = readTyped;
            seenErased = readErased;
            Output.Send(message);
        }

        static string Bounds(Dictionary<string, object> message)
        {
            var bounds = (Dictionary<string, object>)message["bounds"];
            return string.Join(",", bounds["x"], bounds["y"], bounds["width"], bounds["height"]);
        }

        Dictionary<string, object> Read()
        {
            readTyped = KeyActivity.Typed;
            readErased = KeyActivity.Erased;
            var window = NativeMethods.GetForegroundWindow();
            if (window == IntPtr.Zero) return None("no-window", null);

            var app = CachedProcessName(window);
            if (app == null || !apps.Contains(app)) return None("app-not-allowed", app);

            var element = AutomationElement.FocusedElement;
            if (element == null) return None("no-focus", app);

            var info = element.Current;
            if (info.IsPassword) return None("password", app);

            var terminal = info.ClassName == "TermControl";
            var rect = info.BoundingRectangle;
            string text;
            if (terminal)
            {
                string reason;
                text = TerminalInput.Read(element, ref rect, out reason);
                if (text == null) return None(reason, app);
            }
            else
            {
                text = ReadEditableText(element, info);
                if (text == null) return None("not-editable-" + info.ControlType.ProgrammaticName.Replace("ControlType.", ""), app);
            }
            if (text.Length > MaxTextLength) return None("too-long", app);
            if (rect.IsEmpty || rect.Width <= 0 || rect.Height <= 0) return None("no-bounds", app);

            var key = KeyFor(app, element);
            var sameField = key == lastKey;
            lastKey = key;

            return new Dictionary<string, object>
            {
                { "type", "field" },
                { "app", app },
                { "key", key },
                { "text", text },
                { "typed", sameField && readTyped != seenTyped },
                { "erased", sameField && readErased != seenErased },
                { "terminal", terminal },
                { "bounds", new Dictionary<string, object>
                    {
                        { "x", (int)rect.Left },
                        { "y", (int)rect.Top },
                        { "width", (int)rect.Width },
                        { "height", (int)rect.Height },
                    }
                },
            };
        }

        static string ReadEditableText(AutomationElement element, AutomationElement.AutomationElementInformation info)
        {
            object pattern;
            if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
            {
                var value = (ValuePattern)pattern;
                return value.Current.IsReadOnly ? null : value.Current.Value;
            }

            var editable = info.ControlType == ControlType.Edit || info.ControlType == ControlType.Document;
            if (!editable || !element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return null;

            var range = ((TextPattern)pattern).DocumentRange;
            var readOnly = range.GetAttributeValue(TextPattern.IsReadOnlyAttribute);
            if (readOnly is bool && (bool)readOnly) return null;
            return range.GetText(MaxTextLength + 1).TrimEnd('\r', '\n');
        }

        string CachedProcessName(IntPtr window)
        {
            uint processId;
            NativeMethods.GetWindowThreadProcessId(window, out processId);

            string name;
            if (processNames.TryGetValue(processId, out name)) return name;
            name = ProcessNameOf(window);
            processNames[processId] = name;
            return name;
        }
    }
}
