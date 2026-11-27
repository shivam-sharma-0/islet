using System.Threading;

namespace IsletHelper
{
    static class KeyActivity
    {
        const uint VK_RETURN = 0x0D;
        const uint VK_BACK = 0x08;
        const uint VK_DELETE = 0x2E;
        const uint VK_INSERT = 0x2D;
        const uint VK_SPACE = 0x20;
        const uint VK_PROCESSKEY = 0xE5;
        const uint VK_PACKET = 0xE7;

        static int typed;
        static int erased;

        public static int Typed { get { return Thread.VolatileRead(ref typed); } }
        public static int Erased { get { return Thread.VolatileRead(ref erased); } }

        public static void Note(uint key, bool ctrl, bool alt, bool shift)
        {
            if (IsTyping(key, ctrl, alt, shift)) Interlocked.Increment(ref typed);
            else if (IsErasing(key, ctrl)) Interlocked.Increment(ref erased);
        }

        static bool IsTyping(uint key, bool ctrl, bool alt, bool shift)
        {
            if (ctrl && !alt) return key == 'V' || key == 'Z' || key == 'Y';
            if (key == VK_INSERT) return shift;
            if (key == VK_RETURN) return shift;
            return key == VK_SPACE
                || (key >= '0' && key <= 'Z')
                || (key >= 0x60 && key <= 0x6F)
                || (key >= 0xBA && key <= 0xC0)
                || (key >= 0xDB && key <= 0xDF)
                || key == 0xE2
                || key == VK_PROCESSKEY
                || key == VK_PACKET;
        }

        static bool IsErasing(uint key, bool ctrl)
        {
            return key == VK_BACK || key == VK_DELETE || key == VK_RETURN || (ctrl && key == 'X');
        }
    }
}
