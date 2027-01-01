import os
import tempfile

# 全部测试写入独立临时数据目录，不污染真实 data/
os.environ["PLATFORM_DATA_DIR"] = tempfile.mkdtemp(prefix="aitf-platform-test-")
