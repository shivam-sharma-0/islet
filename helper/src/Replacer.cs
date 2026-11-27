using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace IsletHelper
{
    static class Replacer
    {
        const int PasteSettleMs = 150;
        const int ClipboardRestoreMs = 600;
        const byte VK_END = 0x23;
        const byte VK_BACK = 0x08;

        public static bool ReplaceFocusedText(string text, bool send, int erase)
        {
            if (string.IsNullOrEmpty(text)) return false;
            var ok = false;
            var thread = new Thread(() => ok = Run(text, send, erase));
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            thread.Join();
            return ok;
        }

        static DataObject Copy(IDataObject source)
        {
            if (source == null) return null;
            var copy = new DataObject();
            foreach (var format in source.GetFormats(false))
            {
                try
                {
                    var data = source.GetData(format, false);
                    if (data != null) copy.SetData(format, false, data);
                }
                catch (ExternalException)
                {
                }
                catch (OutOfMemoryException)
                {
                }
            }
            return copy.GetFormats().Length > 0 ? copy : null;
        }

        static DataObject Private(string text)
        {
            var data = new DataObject();
            data.SetText(text, TextDataFormat.UnicodeText);
            data.SetData("ExcludeClipboardContentFromMonitorProcessing", new MemoryStream(new byte[4]));
            data.SetData("CanIncludeInClipboardHistory", new MemoryStream(new byte[4]));
            data.SetData("CanUploadToCloudClipboard", new MemoryStream(new byte[4]));
            return data;
        }

        static bool Run(string text, bool send, int erase)
        {
            DataObject backup;
            try
            {
                backup = Copy(Clipboard.GetDataObject());
                Clipboard.SetDataObject(Private(text), true);
            }
            catch (ExternalException)
            {
                return false;
            }

            if (erase > 0)
            {
                NativeMethods.Press(VK_END);
                for (var i = 0; i < erase; i++) NativeMethods.Press(VK_BACK);
            }
            else
            {
                NativeMethods.PressCtrlWith('A');
            }
            NativeMethods.PressCtrlWith('V');
            Thread.Sleep(PasteSettleMs);

            if (send)
            {
                NativeMethods.KeyUp(NativeMethods.VK_CONTROL);
                NativeMethods.Press(NativeMethods.VK_RETURN);
            }

            Thread.Sleep(ClipboardRestoreMs);
            try
            {
                var stillOurs = Clipboard.ContainsText() && Clipboard.GetText() == text;
                if (stillOurs && backup != null) Clipboard.SetDataObject(backup, true);
                else if (stillOurs) Clipboard.Clear();
            }
            catch (ExternalException)
            {
            }
            return true;
        }
    }
}
