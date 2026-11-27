using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace IsletHelper
{
    sealed class KeyboardHook
    {
        const int WH_KEYBOARD_LL = 13;
        const int WM_KEYDOWN = 0x0100;
        const int WM_KEYUP = 0x0101;
        const int WM_SYSKEYDOWN = 0x0104;
        const int WM_SYSKEYUP = 0x0105;
        const int VK_SHIFT = 0x10;
        const int VK_MENU = 0x12;

        delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);

        [StructLayout(LayoutKind.Sequential)]
        struct KeyboardData
        {
            public uint VirtualKey;
            public uint ScanCode;
            public uint Flags;
            public uint Time;
            public UIntPtr ExtraInfo;
        }

        [DllImport("user32.dll", SetLastError = true)]
        static extern IntPtr SetWindowsHookEx(int hookType, HookProc callback, IntPtr module, uint threadId);

        [DllImport("user32.dll")]
        static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);

        [DllImport("kernel32.dll")]
        static extern IntPtr GetModuleHandle(string name);

        readonly HookProc callback;
        IntPtr hook;
        volatile bool armed;
        bool swallowEnterUp;

        public event Action Triggered;

        public KeyboardHook()
        {
            callback = OnKey;
        }

        public void Arm(bool on)
        {
            armed = on;
        }

        public void Start()
        {
            var thread = new Thread(() =>
            {
                hook = SetWindowsHookEx(WH_KEYBOARD_LL, callback, GetModuleHandle(null), 0);
                Application.Run();
            });
            thread.IsBackground = true;
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
        }

        IntPtr OnKey(int code, IntPtr message, IntPtr data)
        {
            if (code >= 0)
            {
                var key = (KeyboardData)Marshal.PtrToStructure(data, typeof(KeyboardData));
                var kind = message.ToInt32();
                var down = kind == WM_KEYDOWN || kind == WM_SYSKEYDOWN;
                var up = kind == WM_KEYUP || kind == WM_SYSKEYUP;
                if (down && key.ExtraInfo != NativeMethods.InjectedMarker)
                {
                    KeyActivity.Note(key.VirtualKey, NativeMethods.IsDown(NativeMethods.VK_CONTROL), NativeMethods.IsDown(VK_MENU), NativeMethods.IsDown(VK_SHIFT));
                }
                if (key.VirtualKey == NativeMethods.VK_RETURN && key.ExtraInfo != NativeMethods.InjectedMarker)
                {

                    if (down && armed && IsCtrlOnly())
                    {
                        armed = false;
                        swallowEnterUp = true;
                        var handler = Triggered;
                        if (handler != null) ThreadPool.QueueUserWorkItem(_ => handler());
                        return new IntPtr(1);
                    }
                    if (up && swallowEnterUp)
                    {
                        swallowEnterUp = false;
                        return new IntPtr(1);
                    }
                }
            }
            return CallNextHookEx(hook, code, message, data);
        }

        static bool IsCtrlOnly()
        {
            return NativeMethods.IsDown(NativeMethods.VK_CONTROL) && !NativeMethods.IsDown(VK_SHIFT) && !NativeMethods.IsDown(VK_MENU);
        }
    }
}
