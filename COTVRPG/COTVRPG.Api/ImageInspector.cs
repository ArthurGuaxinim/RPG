namespace COTVRPG.Api;

public static class ImageInspector
{
    private static readonly uint[] PngCrcTable = CreatePngCrcTable();

    public static bool TryGetFormat(byte[] bytes, out string extension, out string contentType,
        out int width, out int height)
    {
        extension = string.Empty;
        contentType = string.Empty;
        width = height = 0;

        if (TryReadPng(bytes, out width, out height))
        {
            extension = ".png";
            contentType = "image/png";
            return true;
        }

        if (TryReadJpeg(bytes, out width, out height))
        {
            extension = ".jpg";
            contentType = "image/jpeg";
            return true;
        }

        if (TryReadWebp(bytes, out width, out height))
        {
            extension = ".webp";
            contentType = "image/webp";
            return true;
        }

        return false;
    }

    private static bool TryReadJpeg(byte[] bytes, out int width, out int height)
    {
        width = height = 0;
        if (bytes.Length < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8)
            return false;

        for (var index = 2; index + 4 <= bytes.Length;)
        {
            if (bytes[index] != 0xFF)
            {
                index++;
                continue;
            }

            while (index < bytes.Length && bytes[index] == 0xFF)
                index++;
            if (index >= bytes.Length)
                return false;

            var marker = bytes[index++];
            if (marker is 0xD8 or 0xD9 or 0x01 or >= 0xD0 and <= 0xD7)
                continue;
            if (index + 2 > bytes.Length)
                return false;

            var segmentLength = (bytes[index] << 8) | bytes[index + 1];
            if (segmentLength < 2 || index + segmentLength > bytes.Length)
                return false;

            if (marker is >= 0xC0 and <= 0xC3 or >= 0xC5 and <= 0xC7 or
                >= 0xC9 and <= 0xCB or >= 0xCD and <= 0xCF)
            {
                if (segmentLength < 7)
                    return false;
                height = (bytes[index + 3] << 8) | bytes[index + 4];
                width = (bytes[index + 5] << 8) | bytes[index + 6];
                return width > 0 && height > 0;
            }

            index += segmentLength;
        }
        return false;
    }

    private static bool TryReadWebp(byte[] bytes, out int width, out int height)
    {
        width = height = 0;
        if (bytes.Length < 30 ||
            !bytes.AsSpan(0, 4).SequenceEqual("RIFF"u8) ||
            !bytes.AsSpan(8, 4).SequenceEqual("WEBP"u8) ||
            ReadLittleEndianUInt32(bytes, 4) + 8 > bytes.Length ||
            ReadLittleEndianUInt32(bytes, 16) < 10 ||
            20L + ReadLittleEndianUInt32(bytes, 16) > bytes.Length)
            return false;

        if (bytes.AsSpan(12, 4).SequenceEqual("VP8 "u8))
        {
            width = (bytes[26] | (bytes[27] << 8)) & 0x3FFF;
            height = (bytes[28] | (bytes[29] << 8)) & 0x3FFF;
        }
        else if (bytes.AsSpan(12, 4).SequenceEqual("VP8X"u8))
        {
            width = 1 + ReadLittleEndian24(bytes, 24);
            height = 1 + ReadLittleEndian24(bytes, 27);
        }
        else
        {
            return false;
        }

        return width > 0 && height > 0;
    }

    private static bool TryReadPng(byte[] bytes, out int width, out int height)
    {
        width = height = 0;
        if (bytes.Length < 45 || !bytes.AsSpan(0, 8).SequenceEqual(
                new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }))
            return false;

        var offset = 8;
        var sawHeader = false;
        var sawData = false;
        var sawEnd = false;
        while (offset + 12 <= bytes.Length)
        {
            var chunkLength = ReadBigEndianUInt32(bytes, offset);
            var chunkEnd = offset + 12L + chunkLength;
            if (chunkLength > int.MaxValue || chunkEnd > bytes.Length)
                return false;

            var typeOffset = offset + 4;
            var dataOffset = offset + 8;
            var expectedCrc = ReadBigEndianUInt32(bytes, dataOffset + (int)chunkLength);
            if (PngCrc32(bytes, typeOffset, 4 + (int)chunkLength) != expectedCrc)
                return false;

            var chunkType = bytes.AsSpan(typeOffset, 4);
            if (!sawHeader)
            {
                if (!chunkType.SequenceEqual("IHDR"u8) || chunkLength != 13)
                    return false;
                width = ReadBigEndianInt32(bytes, dataOffset);
                height = ReadBigEndianInt32(bytes, dataOffset + 4);
                if (width <= 0 || height <= 0)
                    return false;
                sawHeader = true;
            }
            else if (chunkType.SequenceEqual("IDAT"u8))
            {
                sawData = true;
            }
            else if (chunkType.SequenceEqual("IEND"u8))
            {
                if (chunkLength != 0 || chunkEnd != bytes.Length)
                    return false;
                sawEnd = true;
                break;
            }

            offset = (int)chunkEnd;
        }

        return sawHeader && sawData && sawEnd;
    }

    private static uint PngCrc32(byte[] bytes, int offset, int length)
    {
        var crc = 0xFFFFFFFFu;
        for (var index = offset; index < offset + length; index++)
            crc = (crc >> 8) ^ PngCrcTable[(int)((crc ^ bytes[index]) & 0xFF)];
        return ~crc;
    }

    private static uint[] CreatePngCrcTable()
    {
        var table = new uint[256];
        for (var index = 0; index < table.Length; index++)
        {
            var value = (uint)index;
            for (var bit = 0; bit < 8; bit++)
                value = (value & 1) != 0 ? (value >> 1) ^ 0xEDB88320u : value >> 1;
            table[index] = value;
        }
        return table;
    }

    private static int ReadBigEndianInt32(byte[] bytes, int offset) =>
        unchecked((int)ReadBigEndianUInt32(bytes, offset));

    private static uint ReadBigEndianUInt32(byte[] bytes, int offset) =>
        ((uint)bytes[offset] << 24) | ((uint)bytes[offset + 1] << 16) |
        ((uint)bytes[offset + 2] << 8) | bytes[offset + 3];

    private static int ReadLittleEndian24(byte[] bytes, int offset) =>
        bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);

    private static uint ReadLittleEndianUInt32(byte[] bytes, int offset) =>
        (uint)bytes[offset] | ((uint)bytes[offset + 1] << 8) |
        ((uint)bytes[offset + 2] << 16) | ((uint)bytes[offset + 3] << 24);
}
