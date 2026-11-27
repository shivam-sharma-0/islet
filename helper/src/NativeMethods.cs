using System;
using System.Runtime.InteropServices;

namespace IsletHelper
{
    static class NativeMethods
    {
        public static readonly UIntPtr InjectedMarker = new UIntPtr(0x49534C44);

        const uint KEYEVENTF_KEYUP = 0x0002;
        public const byte VK_CONTROL = 0x11;
        public const byte VK_RETURN = 0x0D;

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

        public static void EnableDpiAwareness()
        {
            try
            {
                if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
            }
            catch (EntryPointNotFoundException)
            {
            }
            SetProcessDPIAware();
        }

        public static bool IsDown(int virtualKey)
        {
            return (GetAsyncKeyState(virtualKey) & 0x8000) != 0;
        }

        public static void KeyDown(byte virtualKey)
        {
            keybd_event(virtualKey, 0, 0, InjectedMarker);
        }

        public static void KeyUp(byte virtualKey)
        {
            keybd_event(virtualKey, 0, KEYEVENTF_KEYUP, InjectedMarker);
        }

        public static void Press(byte virtualKey)
        {
            KeyDown(virtualKey);
            KeyUp(virtualKey);
        }

        public static void PressCtrlWith(char key)
        {
            KeyDown(VK_CONTROL);
            Press((byte)char.ToUpperInvariant(key));
            KeyUp(VK_CONTROL);
        }
    }
}
