cmake_minimum_required(VERSION 3.15)
project(Poolrooms CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

include(FetchContent)

# GLFW - windowing/input
FetchContent_Declare(
  glfw
  GIT_REPOSITORY https://github.com/glfw/glfw.git
  GIT_TAG        3.4
)
set(GLFW_BUILD_DOCS OFF CACHE BOOL "" FORCE)
set(GLFW_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(GLFW_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(glfw)

# GLM - math
FetchContent_Declare(
  glm
  GIT_REPOSITORY https://github.com/g-truc/glm.git
  GIT_TAG        1.0.1
)
FetchContent_MakeAvailable(glm)

add_executable(poolrooms
  src/main.cpp
  src/gl_core.cpp
)

target_include_directories(poolrooms PRIVATE src)
target_link_libraries(poolrooms PRIVATE glfw glm::glm)

if (WIN32)
  target_link_libraries(poolrooms PRIVATE opengl32 winmm)
elseif(APPLE)
  target_link_libraries(poolrooms PRIVATE "-framework OpenGL")
else()
  find_package(OpenGL REQUIRED)
  target_link_libraries(poolrooms PRIVATE OpenGL::GL)
endif()

# Copy shaders next to the built executable so relative paths in main.cpp work
add_custom_command(TARGET poolrooms POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_directory
          ${CMAKE_SOURCE_DIR}/shaders $<TARGET_FILE_DIR:poolrooms>/shaders
)
